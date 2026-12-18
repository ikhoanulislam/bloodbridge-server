import { Router, type Request, type Response, type ErrorRequestHandler } from "express";
import { ObjectId, type Filter } from "mongodb";
import Stripe from "stripe";
import { db } from "../config/database.js";
import { env } from "../config/env.js";
import { verifyJWT, requireRoles } from "../middlewares/auth.middleware.js";

type Funding = { _id: ObjectId; userId: string; userName: string; amount: number; currency: "usd"; status: "pending"|"paid"|"expired"|"failed"; sessionId?: string; createdAt: Date; updatedAt: Date; paidAt?: Date };
type Actor = { id: string; name: string; role: "admin"|"volunteer"|"donor" };
const records = db.collection<Funding>("funding");
export const fundingRouter = Router();
const all = requireRoles("donor","volunteer","admin");
class FundingError extends Error { constructor(public status:number,message:string){super(message);} }
function stripeClient(){
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key?.startsWith("sk_test_")) throw new FundingError(503,"Stripe test mode is not configured.");
  return new Stripe(key,{timeout:15000,maxNetworkRetries:1});
}
function actor(res:Response){return res.locals.authUser as Actor;}
function row(f:Funding){return {id:String(f._id),name:f.userName,amount:f.amount,currency:f.currency,status:f.status,createdAt:f.createdAt,paidAt:f.paidAt};}
function origin(){
  const url=new URL(env.CLIENT_URL);
  if(url.protocol!=="https:"&&!(url.protocol==="http:"&&["localhost","127.0.0.1"].includes(url.hostname))) throw new FundingError(503,"Funding return URL is not configured.");
  return url.origin;
}
async function reconcile(session:Stripe.Checkout.Session,owner?:string){
  const ref=session.metadata?.fundingId;
  if(session.livemode||session.mode!=="payment"||!ref||!/^[a-f0-9]{24}$/i.test(ref))return null;
  const f=await records.findOne({_id:new ObjectId(ref),sessionId:session.id,...(owner?{userId:owner}:{})});
  if(!f||session.client_reference_id!==f.userId||session.amount_total!==f.amount||session.currency!==f.currency)return null;
  if(session.payment_status==="paid"&&session.status==="complete"){
    const now=new Date();
    await records.updateOne({_id:f._id,sessionId:session.id,status:"pending"},{$set:{status:"paid",paidAt:now,updatedAt:now}});
  }else if(session.status==="expired"){
    await records.updateOne({_id:f._id,sessionId:session.id,status:"pending"},{$set:{status:"expired",updatedAt:new Date()}});
  }
  return records.findOne({_id:f._id});
}
fundingRouter.post("/funding/checkout",verifyJWT,all,async(req,res)=>{
  const stripe=stripeClient(),a=actor(res);
  const amount=req.body?.amount; // integer cents, USD
  if(typeof amount!=="number"||!Number.isSafeInteger(amount)||amount<500||amount>50000)throw new FundingError(400,"Enter a test amount between $5 and $500.");
  const recent=await records.countDocuments({userId:a.id,createdAt:{$gt:new Date(Date.now()-60000)}});
  if(recent>=5)throw new FundingError(429,"Please wait before creating another checkout.");
  const base=origin(),now=new Date(),id=new ObjectId();
  await records.insertOne({_id:id,userId:a.id,userName:a.name,amount,currency:"usd",status:"pending",createdAt:now,updatedAt:now});
  try{
    const s=await stripe.checkout.sessions.create({
      mode:"payment",adaptive_pricing:{enabled:false},client_reference_id:a.id,
      metadata:{fundingId:String(id)},
      line_items:[{quantity:1,price_data:{currency:"usd",unit_amount:amount,product_data:{name:"BloodBridge test contribution"}}}],
      success_url:base+"/funding/success?session_id={CHECKOUT_SESSION_ID}",
      cancel_url:base+"/funding?canceled=1",
    },{idempotencyKey:"bloodbridge-funding-"+String(id)});
    if(s.livemode||!s.url||new URL(s.url).hostname!=="checkout.stripe.com"||new URL(s.url).protocol!=="https:")throw new Error("Invalid checkout URL");
    await records.updateOne({_id:id},{$set:{sessionId:s.id,updatedAt:new Date()}});
    res.json({success:true,url:s.url});
  }catch{
    await records.updateOne({_id:id,status:"pending"},{$set:{status:"failed",updatedAt:new Date()}});
    throw new FundingError(502,"Unable to start test checkout. Try again later.");
  }
});
fundingRouter.post("/funding/confirm",verifyJWT,all,async(req,res)=>{
  const stripe=stripeClient(),id=req.body?.sessionId;
  if(typeof id!=="string"||!/^cs_test_[A-Za-z0-9_]{1,250}$/.test(id))throw new FundingError(400,"Invalid test checkout session.");
  const a=actor(res),record=await records.findOne({sessionId:id,userId:a.id});
  if(!record)throw new FundingError(404,"Checkout not found.");
  const s=await stripe.checkout.sessions.retrieve(id);
  const item=await reconcile(s,a.id);
  if(!item)throw new FundingError(409,"Checkout details could not be verified.");
  res.json({success:true,item:row(item)});
});
fundingRouter.get("/funding/history",verifyJWT,all,async(req,res)=>{
  const a=actor(res),raw=req.query.page,page=raw===undefined?1:Number(raw);
  if(!Number.isSafeInteger(page)||page<1||page>1000)throw new FundingError(400,"Invalid page.");
  const filter:Filter<Funding>=a.role==="admin"?{}:{userId:a.id};
  const limit=10;
  const [items,total,summary]=await Promise.all([
    records.find(filter).sort({createdAt:-1,_id:-1}).skip((page-1)*limit).limit(limit).toArray(),
    records.countDocuments(filter),
    records.aggregate<{total:number;count:number}>([{$match:{...filter,status:"paid",currency:"usd"}},{$group:{_id:null,total:{$sum:"$amount"},count:{$sum:1}}}]).toArray()
  ]);
  res.json({success:true,items:items.map(row),total,page,pages:Math.ceil(total/limit),totalPaid:summary[0]?.total??0,paidCount:summary[0]?.count??0,scope:a.role==="admin"?"all":"mine"});
});
export async function fundingWebhook(req:Request,res:Response){
  const signingSecret=process.env.STRIPE_WEBHOOK_SECRET?.trim();
  const signature=req.get("stripe-signature");
  if(!signingSecret?.startsWith("whsec_")){res.status(503).json({success:false,message:"Webhook is not configured."});return;}
  if(!signature||!Buffer.isBuffer(req.body)){res.status(400).json({success:false,message:"Invalid webhook."});return;}
  let stripe:Stripe,event:Stripe.Event;
  try{stripe=stripeClient();event=stripe.webhooks.constructEvent(req.body,signature,signingSecret);}
  catch{res.status(400).json({success:false,message:"Invalid webhook signature or configuration."});return;}
  if(event.livemode){res.status(400).json({success:false});return;}
  try{
    if(event.type==="checkout.session.completed"||event.type==="checkout.session.async_payment_succeeded"||event.type==="checkout.session.expired"){
      const session=await stripe.checkout.sessions.retrieve(event.data.object.id);
      await reconcile(session);
    }
    res.json({received:true});
  }catch{res.status(503).json({success:false,message:"Unable to reconcile payment."});}
}
const errorHandler:ErrorRequestHandler=(err,_req,res,next)=>{
  if(res.headersSent){next(err);return;}
  if(err instanceof FundingError){res.status(err.status).json({success:false,message:err.message});return;}
  console.error("Funding API error:",err instanceof Error?err.name:"Unknown");
  res.status(500).json({success:false,message:"Unable to complete test funding request."});
};
fundingRouter.get("/funding/community",verifyJWT,all,async(req,res)=>{
  const raw=req.query.page,page=raw===undefined?1:Number(raw);
  if(!Number.isSafeInteger(page)||page<1||page>1000)throw new FundingError(400,"Invalid page.");
  const filter:Filter<Funding>={status:"paid",currency:"usd"};
  const limit=10;
  const [items,total,summary]=await Promise.all([
    records.find(filter).sort({paidAt:-1,_id:-1}).skip((page-1)*limit).limit(limit).toArray(),
    records.countDocuments(filter),
    records.aggregate<{total:number}>([{$match:filter},{$group:{_id:null,total:{$sum:"$amount"}}}]).toArray()
  ]);
  res.set("Cache-Control","private, no-store");
  res.json({success:true,items:items.map(f=>({id:String(f._id),name:f.userName,amount:f.amount,date:f.paidAt??f.createdAt})),total,page,pages:Math.ceil(total/limit),totalPaid:summary[0]?.total??0});
});
fundingRouter.use(errorHandler);

