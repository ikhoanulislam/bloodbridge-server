import { Router, type ErrorRequestHandler, type Request, type Response } from "express";
import { ObjectId, type Filter } from "mongodb";
import { db } from "../config/database.js";
import { verifyJWT, requireRoles } from "../middlewares/auth.middleware.js";

type Role = "donor" | "volunteer" | "admin";
type Status = "pending" | "inprogress" | "done" | "canceled";
type RequestFields = {
  recipientName: string; division: string; district: string; upazila: string;
  hospitalName: string; fullAddress: string; bloodGroup: string;
  donationDate: string; donationTime: string; requestMessage: string;
};
type Donation = RequestFields & {
  _id: ObjectId; requesterId: string; requesterName: string; requesterEmail: string;
  status: Status; donorId?: string; donorName?: string; donorEmail?: string;
  createdAt: Date; updatedAt: Date;
};
type Account = {
  _id: ObjectId | string; name: string; email: string; image?: string;
  bloodGroup: string; division: string; district: string; upazila: string;
  role: Role; status: "active" | "blocked"; createdAt: Date; updatedAt: Date;
};
type Actor = Pick<Account, "name" | "email" | "role" | "status"> & { id: string };
const requests = db.collection<Donation>("donation_requests");
const users = db.collection<Account>("user");
const groups = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const statuses: Status[] = ["pending", "inprogress", "done", "canceled"];
export const coreRouter = Router();

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
function actor(res: Response): Actor { return res.locals.authUser as Actor; }
function id(value: unknown): ObjectId {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) {
    throw new HttpError(400, "Invalid request ID.");
  }
  return new ObjectId(value);
}
function userId(value: string): ObjectId | string {
  return /^[a-f0-9]{24}$/i.test(value) ? new ObjectId(value) : value;
}
function body(req: Request): Record<string, unknown> {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) throw new HttpError(400, "Expected JSON object.");
  return req.body as Record<string, unknown>;
}
function field(input: Record<string, unknown>, key: string, max: number): string {
  const value = input[key];
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new HttpError(400, "Invalid " + key + ".");
  }
  return value.trim();
}
function group(value: string): string {
  if (!groups.includes(value)) throw new HttpError(400, "Invalid blood group.");
  return value;
}
function fields(input: Record<string, unknown>): RequestFields {
  const donationDate = field(input, "donationDate", 10);
  const donationTime = field(input, "donationTime", 5);
  const date = new Date(donationDate + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(donationDate) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== donationDate) {
    throw new HttpError(400, "Invalid donation date.");
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(donationTime)) throw new HttpError(400, "Invalid donation time.");
  return {
    recipientName: field(input, "recipientName", 100),
    division: field(input, "division", 80), district: field(input, "district", 80),
    upazila: field(input, "upazila", 80), hospitalName: field(input, "hospitalName", 160),
    fullAddress: field(input, "fullAddress", 300), bloodGroup: group(field(input, "bloodGroup", 3)),
    donationDate, donationTime, requestMessage: field(input, "requestMessage", 1000),
  };
}
function paging(req: Request) {
  const read = (v: unknown, fallback: number, max: number) => {
    if (v === undefined) return fallback;
    if (typeof v !== "string" || !/^\d+$/.test(v)) throw new HttpError(400, "Invalid pagination.");
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new HttpError(400, "Invalid pagination.");
    return n;
  };
  const page = read(req.query.page, 1, 1000), limit = read(req.query.limit, 10, 50);
  return { page, limit, skip: (page - 1) * limit };
}
function statusFilter(req: Request): Filter<Donation> {
  const status = req.query.status;
  if (status === undefined || status === "all") return {};
  if (typeof status !== "string" || !statuses.includes(status as Status)) throw new HttpError(400,"Invalid status.");
  return { status: status as Status };
}
function publicRequest(r: Donation) {
  return { id: String(r._id), recipientName: r.recipientName, bloodGroup: r.bloodGroup,
    division: r.division, district: r.district, upazila: r.upazila, hospitalName: r.hospitalName,
    donationDate: r.donationDate, donationTime: r.donationTime, status: r.status };
}
function privateRequest(r: Donation) { const { _id, ...rest } = r; return { id: String(_id), ...rest }; }
function account(u: Account) {
  return { id: String(u._id), name: u.name, email: u.email, image: u.image ?? null, bloodGroup: u.bloodGroup,
    division: u.division, district: u.district, upazila: u.upazila, role: u.role, status: u.status, createdAt: u.createdAt };
}
const accountProjection = { name:1, email:1, image:1, bloodGroup:1, division:1, district:1, upazila:1, role:1, status:1, createdAt:1 };
const staff = requireRoles("admin","volunteer");
const all = requireRoles("admin","volunteer","donor");
async function list(req: Request, res: Response, filter: Filter<Donation>, isPublic = false) {
  const { page, limit, skip } = paging(req);
  const [items,total] = await Promise.all([
    requests.find(filter).sort({createdAt:-1,_id:-1}).skip(skip).limit(limit).toArray(),
    requests.countDocuments(filter)
  ]);
  res.json({success:true, items:items.map(r=>isPublic ? publicRequest(r) : privateRequest(r)), page, limit, total, pages:Math.ceil(total/limit)});
}
async function findRequest(value: unknown) {
  const record = await requests.findOne({_id:id(value)});
  if (!record) throw new HttpError(404,"Donation request not found.");
  return record;
}
function checkOwnerOrAdmin(r: Donation, a: Actor) {
  if (a.role !== "admin" && !(a.role === "donor" && r.requesterId === a.id)) throw new HttpError(403,"Access forbidden.");
}
coreRouter.get("/requests", async (req,res) => { await list(req,res,{status:"pending"},true); });
coreRouter.get("/requests/mine", verifyJWT, requireRoles("donor"), async (req,res) => {
  await list(req,res,{...statusFilter(req),requesterId:actor(res).id});
});
coreRouter.get("/requests/manage",verifyJWT,staff,async(req,res)=> { await list(req,res,statusFilter(req)); });
coreRouter.post("/requests", verifyJWT,requireRoles("donor"),async(req,res)=>{
  const a=actor(res), input=fields(body(req)), now=new Date();
  const doc: Donation={_id:new ObjectId(),...input,requesterId:a.id,requesterName:a.name,requesterEmail:a.email,status:"pending",createdAt:now,updatedAt:now};
  await requests.insertOne(doc);
  res.status(201).json({success:true,item:privateRequest(doc)});
});
coreRouter.get("/requests/:id",verifyJWT,all,async(req,res)=>{
  const r=await findRequest(req.params.id), a=actor(res);
  const allowed=a.role==="admin"||a.role==="volunteer"||r.requesterId===a.id||r.donorId===a.id;
  if (!allowed && r.status!=="pending") throw new HttpError(403,"Access forbidden.");
  res.json({success:true,item:allowed?privateRequest(r):{...publicRequest(r),fullAddress:r.fullAddress,requestMessage:r.requestMessage,requesterName:r.requesterName}});
});
coreRouter.patch("/requests/:id",verifyJWT,requireRoles("admin","donor"),async(req,res)=>{
  const r=await findRequest(req.params.id), a=actor(res);
  checkOwnerOrAdmin(r,a);
  if (r.status!=="pending") throw new HttpError(409,"Only pending requests can be edited.");
  const condition: Filter<Donation>={_id:r._id,status:"pending",...(a.role==="admin"?{}:{requesterId:a.id})};
  const result=await requests.updateOne(condition,{$set:{...fields(body(req)),updatedAt:new Date()}});
  if (!result.matchedCount) throw new HttpError(409,"Request has changed. Refresh and try again.");
  res.json({success:true});
});
coreRouter.delete("/requests/:id",verifyJWT,requireRoles("admin","donor"),async(req,res)=>{
  const r=await findRequest(req.params.id), a=actor(res);
  checkOwnerOrAdmin(r,a);
  if(a.role==="donor" && r.status!=="pending" && r.status!=="canceled") throw new HttpError(409,"Only pending or canceled requests can be deleted.");
  const result=await requests.deleteOne({_id:r._id,...(a.role==="admin"?{}:{requesterId:a.id,status:{$in:["pending","canceled"]}})});
  if(!result.deletedCount) throw new HttpError(409,"Request has changed.");
  res.json({success:true});
});
coreRouter.post("/requests/:id/donate",verifyJWT,requireRoles("donor"),async(req,res)=>{
  const a=actor(res);
  const result=await requests.updateOne({_id:id(req.params.id),status:"pending",requesterId:{$ne:a.id}},{$set:{status:"inprogress",donorId:a.id,donorName:a.name,donorEmail:a.email,updatedAt:new Date()}});
  if(!result.matchedCount) throw new HttpError(409,"Request is unavailable or belongs to you.");
  res.json({success:true});
});
coreRouter.patch("/requests/:id/status",verifyJWT,all,async(req,res)=>{
  const a=actor(res),r=await findRequest(req.params.id);
  const change=body(req).status;
  if(a.role==="donor"&&r.requesterId!==a.id) throw new HttpError(403,"Access forbidden.");
  if(!(r.status==="inprogress"&&(change==="done"||change==="canceled"))) throw new HttpError(409,"Invalid status transition.");
  const result=await requests.updateOne({_id:r._id,status:r.status,...(a.role==="donor"?{requesterId:a.id}:{})},{$set:{status:change,updatedAt:new Date()}});
  if(!result.matchedCount) throw new HttpError(409,"Request has changed.");
  res.json({success:true});
});
coreRouter.get("/profile",verifyJWT,all,async(_req,res)=>{
  const u=await users.findOne({_id:userId(actor(res).id)},{projection:accountProjection});
  if(!u) throw new HttpError(404,"Account not found.");
  res.json({success:true,user:account(u)});
});
coreRouter.patch("/profile",verifyJWT,all,async(req,res)=>{
  const a=actor(res), b=body(req);
  const update={name:field(b,"name",100),bloodGroup:group(field(b,"bloodGroup",3)),division:field(b,"division",80),district:field(b,"district",80),upazila:field(b,"upazila",80),updatedAt:new Date()};
  const result=await users.updateOne({_id:userId(a.id),status:"active"},{$set:update});
  if(!result.matchedCount) throw new HttpError(403,"Account not active.");
  res.json({success:true});
});
coreRouter.get("/donors",async(req,res)=>{
  const {page,limit,skip}=paging(req);
  const filter:Filter<Account>={role:"donor",status:"active"};
  for(const k of ["division","district","upazila","bloodGroup"] as const) {
    const value=req.query[k];
    if(value!==undefined) {
      if(typeof value!=="string"||!value.trim()||value.length>80) throw new HttpError(400,"Invalid filter.");
      filter[k]=k==="bloodGroup"?group(value):value.trim();
    }
  }
  const [items,total]=await Promise.all([users.find(filter,{projection:{name:1,bloodGroup:1,division:1,district:1,upazila:1}}).sort({_id:1}).skip(skip).limit(limit).toArray(),users.countDocuments(filter)]);
  res.json({success:true,items:items.map(u=>({id:String(u._id),name:u.name,bloodGroup:u.bloodGroup,division:u.division,district:u.district,upazila:u.upazila})),page,limit,total,pages:Math.ceil(total/limit)});
});
coreRouter.get("/admin/users",verifyJWT,requireRoles("admin"),async(req,res)=>{
  const {page,limit,skip}=paging(req), filter:Filter<Account>={};
  const status=req.query.status;
  if(status!==undefined&&status!=="all") {
    if(status!=="active"&&status!=="blocked") throw new HttpError(400,"Invalid account status.");
    filter.status=status;
  }
  const [items,total]=await Promise.all([users.find(filter,{projection:accountProjection}).sort({createdAt:-1,_id:-1}).skip(skip).limit(limit).toArray(),users.countDocuments(filter)]);
  res.json({success:true,items:items.map(account),page,limit,total,pages:Math.ceil(total/limit)});
});
coreRouter.patch("/admin/users/:id",verifyJWT,requireRoles("admin"),async(req,res)=>{
  const a=actor(res), rawId=String(req.params.id), b=body(req);
  if(rawId===a.id) throw new HttpError(403,"You cannot change your own role or status.");
  const update:Partial<Account>={updatedAt:new Date()};
  if(b.role!==undefined) {
    if(b.role!=="donor"&&b.role!=="volunteer"&&b.role!=="admin") throw new HttpError(400,"Invalid role.");
    update.role=b.role;
  }
  if(b.status!==undefined) {
    if(b.status!=="active"&&b.status!=="blocked") throw new HttpError(400,"Invalid status.");
    update.status=b.status;
  }
  if(update.role===undefined&&update.status===undefined) throw new HttpError(400,"No changes supplied.");
  if(update.role==="admin"&&update.status==="blocked") throw new HttpError(400,"Cannot promote a blocked admin.");
  const uid=userId(rawId);
  const result=await users.updateOne({_id:uid,role:{$ne:"admin"},...(update.role==="admin"?{status:"active"}:{})},{$set:update});
  if(!result.matchedCount) throw new HttpError(403,"Account not found, blocked, or a protected administrator.");
  if(update.status==="blocked") await db.collection<{userId:ObjectId|string}>("session").deleteMany({userId:{$in:[rawId,uid]}});
  res.json({success:true});
});
coreRouter.get("/dashboard/stats",verifyJWT,all,async(_req,res)=>{
  const a=actor(res);
  const filter:Filter<Donation>=a.role==="donor"?{requesterId:a.id}:{};
  const counts=await Promise.all(statuses.map(status=>requests.countDocuments({...filter,status})));
  const stats=Object.fromEntries(statuses.map((s,i)=>[s,counts[i]]));
  const total=counts.reduce((sum,n)=>sum+n,0);
  const donorCount=a.role!=="donor"?await users.countDocuments({role:"donor",status:"active"}):undefined;
  const funding = a.role!=="donor" ? await db.collection("funding").aggregate<{total:number}>([{$match:{status:"paid",currency:"usd"}},{$group:{_id:null,total:{$sum:"$amount"}}}]).toArray() : [];
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()-11, 1));
  const trends = await requests.aggregate<{_id:string;count:number}>([
    {$match:{...filter,createdAt:{$gte:start,$lte:now}}},
    {$group:{_id:{$dateToString:{format:"%Y-%m-%d",date:"$createdAt",timezone:"Asia/Dhaka"}},count:{$sum:1}}},
    {$sort:{_id:1}}
  ]).toArray();
  res.json({success:true,stats:{...stats,total,trends,...(donorCount===undefined?{}:{donorCount}),...(a.role!=="donor"?{fundingTotal:funding[0]?.total??0}:{})}});
});
const handleError:ErrorRequestHandler=(err,_req,res,next)=>{
  if(res.headersSent){next(err);return;}
  if(err instanceof HttpError){res.status(err.status).json({success:false,message:err.message});return;}
  console.error("Core API error:",err instanceof Error?err.name:"Unknown");
  res.status(500).json({success:false,message:"Unable to complete the request."});
};
// Authenticated avatar upload (JPEG only, capped below the existing JSON body limit).
coreRouter.post("/profile/avatar", verifyJWT, all, async (req, res) => {
  const key = process.env.IMGBB_API_KEY?.trim();
  if (!key) throw new HttpError(503, "Image upload is not configured.");
  const image = field(body(req), "image", 560000);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(image) || image.length % 4 !== 0) {
    throw new HttpError(400, "Invalid image data.");
  }
  const bytes = Buffer.from(image, "base64");
  if (bytes.length < 4 || bytes.length > 400 * 1024 ||
      bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff ||
      bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) {
    throw new HttpError(400, "A JPEG image under 400 KB is required.");
  }
  const uid = userId(actor(res).id);
  type AvatarAccount = Account & { avatarUploadAt?: Date };
  const accounts = db.collection<AvatarAccount>("user");
  const now = new Date();
  const limit = await accounts.updateOne(
    { _id: uid, status: "active", $or: [
      { avatarUploadAt: { $exists: false } },
      { avatarUploadAt: { $lte: new Date(now.getTime() - 30000) } }
    ] },
    { $set: { avatarUploadAt: now } }
  );
  if (!limit.matchedCount) throw new HttpError(429, "Please wait 30 seconds before another upload.");
  const endpoint = new URL("https://api.imgbb.com/1/upload");
  endpoint.searchParams.set("key", key);
  const form = new FormData();
  form.set("image", image);
  let result: { success?: boolean; data?: { url?: string } };
  try {
    const response = await fetch(endpoint, {
      method: "POST", body: form, redirect: "error", signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error("Provider rejected upload");
    result = await response.json() as typeof result;
  } catch {
    throw new HttpError(502, "Image service is unavailable. Try again later.");
  }
  let url: URL;
  try {
    if (!result.success || typeof result.data?.url !== "string") throw new Error("Missing image");
    url = new URL(result.data.url);
    if (url.protocol !== "https:" || url.hostname !== "i.ibb.co" || url.username || url.password || url.port) throw new Error("Unexpected image URL");
  } catch {
    throw new HttpError(502, "Image service returned an invalid response.");
  }
  const saved = await accounts.updateOne(
    { _id: uid, status: "active" },
    { $set: { image: url.href, updatedAt: new Date() } }
  );
  if (!saved.matchedCount) throw new HttpError(403, "Account is not active.");
  res.json({ success: true, image: url.href });
});
const contactMessages=db.collection<{
  name:string; email:string; subject:string; message:string; createdAt:Date;
}>("contact_messages");
let contactWindow=0,contactSubmissions=0;
coreRouter.post("/contact",async(req,res)=>{
  const clean=(v:unknown,max:number,min=1)=>{
    if(typeof v!=="string"||v.trim().length<min||v.trim().length>max)throw new HttpError(400,"Please complete the contact form correctly.");
    return v.trim();
  };
  if(req.body?.website)throw new HttpError(400,"Invalid form submission.");
  const name=clean(req.body?.name,80),email=clean(req.body?.email,160).toLowerCase();
  const subject=clean(req.body?.subject,120),message=clean(req.body?.message,1500,10);
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new HttpError(400,"Enter a valid email address.");
  const hour=Math.floor(Date.now()/3600000);
  if(contactWindow!==hour){contactWindow=hour;contactSubmissions=0;}
  if(contactSubmissions>=100)throw new HttpError(429,"Contact service is busy. Please try later.");
  contactSubmissions++;
  await contactMessages.insertOne({name,email,subject,message,createdAt:new Date()});
  res.status(201).json({success:true});
});
coreRouter.get("/admin/contact-messages",verifyJWT,requireRoles("admin"),async(req,res)=>{
  const raw=req.query.page,page=raw===undefined?1:Number(raw);
  if(!Number.isSafeInteger(page)||page<1||page>1000)throw new HttpError(400,"Invalid page.");
  const [items,total]=await Promise.all([
    contactMessages.find({}).sort({createdAt:-1,_id:-1}).skip((page-1)*10).limit(10).toArray(),
    contactMessages.countDocuments({})
  ]);
  res.set("Cache-Control","private, no-store");
  res.json({success:true,items:items.map(v=>({id:String(v._id),name:v.name,email:v.email,subject:v.subject,message:v.message,createdAt:v.createdAt})),page,total,pages:Math.ceil(total/10)});
});
// Public, aggregate-only community impact.
// Location names: Open Admin Data Bangladesh, CC-BY-4.0.
// https://github.com/open-admin-data/bangladesh-administrative-divisions
const impactLocations = [
  {
    "division": "Barishal",
    "districts": [
      "Barguna",
      "Barishal",
      "Bhola",
      "Jhalokati",
      "Patuakhali",
      "Pirojpur"
    ]
  },
  {
    "division": "Chattogram",
    "districts": [
      "Bandarban",
      "Brahmanbaria",
      "Chandpur",
      "Chattogram",
      "Cumilla",
      "Cox's Bazar",
      "Feni",
      "Khagrachhari",
      "Lakshmipur",
      "Noakhali",
      "Rangamati"
    ]
  },
  {
    "division": "Dhaka",
    "districts": [
      "Dhaka",
      "Faridpur",
      "Gazipur",
      "Gopalganj",
      "Kishoreganj",
      "Madaripur",
      "Manikganj",
      "Munshiganj",
      "Narayanganj",
      "Narsingdi",
      "Rajbari",
      "Shariatpur",
      "Tangail"
    ]
  },
  {
    "division": "Khulna",
    "districts": [
      "Bagerhat",
      "Chuadanga",
      "Jashore",
      "Jhenaidah",
      "Khulna",
      "Kushtia",
      "Magura",
      "Meherpur",
      "Narail",
      "Satkhira"
    ]
  },
  {
    "division": "Mymensingh",
    "districts": [
      "Jamalpur",
      "Mymensingh",
      "Netrakona",
      "Sherpur"
    ]
  },
  {
    "division": "Rajshahi",
    "districts": [
      "Bogura",
      "Joypurhat",
      "Naogaon",
      "Natore",
      "Chapainababganj",
      "Pabna",
      "Rajshahi",
      "Sirajganj"
    ]
  },
  {
    "division": "Rangpur",
    "districts": [
      "Dinajpur",
      "Gaibandha",
      "Kurigram",
      "Lalmonirhat",
      "Nilphamari",
      "Panchagarh",
      "Rangpur",
      "Thakurgaon"
    ]
  },
  {
    "division": "Sylhet",
    "districts": [
      "Habiganj",
      "Moulvibazar",
      "Sunamganj",
      "Sylhet"
    ]
  }
];
coreRouter.get("/public/impact", async (_req, res) => {
  const active: Filter<Account> = { role: "donor", status: "active" };
  const [activeDonors, pendingRequests, completedRequests, rows] = await Promise.all([
    users.countDocuments(active, { maxTimeMS: 5000 }),
    requests.countDocuments({ status: "pending" }, { maxTimeMS: 5000 }),
    requests.countDocuments({ status: "done" }, { maxTimeMS: 5000 }),
    users.aggregate<{ _id: { division: string; district: string }; count: number }>([
      { $match: { ...active, $or: impactLocations.map(({ division, districts }) => ({
        division, district: { $in: districts }
      })) } },
      { $group: { _id: { division: "$division", district: "$district" }, count: { $sum: 1 } } }
    ], { maxTimeMS: 5000 }).toArray()
  ]);
  const districts = rows.map(({ _id, count }) => ({ ..._id, count }));
  res.set("Cache-Control", "public, max-age=30");
  res.json({
    success: true,
    activeDonors,
    pendingRequests,
    completedRequests,
    districts,
    updatedAt: new Date().toISOString(),
  });
});

// Homepage community feed; only explicitly opted-in donors are featured.
type SpotlightAccount = Account & { spotlightOptIn?: boolean; spotlightName?: string };
const spotlightUsers = db.collection<SpotlightAccount>("user");
const spotlightAlias = /^[\p{L}\p{M} .'-]{2,32}$/u;

coreRouter.get("/profile/spotlight", verifyJWT, requireRoles("donor"), async (_req, res) => {
  const u = await spotlightUsers.findOne(
    { _id: userId(actor(res).id), role: "donor", status: "active" },
    { projection: { spotlightOptIn: 1, spotlightName: 1 } }
  );
  if (!u) throw new HttpError(403, "Account is not active.");
  res.set("Cache-Control", "private, no-store");
  res.json({ success: true, enabled: u.spotlightOptIn === true, displayName: u.spotlightName ?? "" });
});

coreRouter.patch("/profile/spotlight", verifyJWT, requireRoles("donor"), async (req, res) => {
  const input = body(req);
  if (typeof input.enabled !== "boolean") throw new HttpError(400, "Invalid consent setting.");
  const enabled = input.enabled;
  let displayName = "";
  if (enabled) {
    if (typeof input.displayName !== "string") throw new HttpError(400, "Enter a display name.");
    displayName = input.displayName.trim();
    if (!spotlightAlias.test(displayName) || !/\p{L}/u.test(displayName)) {
      throw new HttpError(400, "Choose a display name of 2-32 letters, spaces, apostrophes or hyphens.");
    }
  }
  const result = await spotlightUsers.updateOne(
    { _id: userId(actor(res).id), role: "donor", status: "active" },
    { $set: { spotlightOptIn: enabled, spotlightName: displayName } }
  );
  if (!result.matchedCount) throw new HttpError(403, "Account is not active.");
  res.set("Cache-Control", "private, no-store");
  res.json({ success: true, enabled, displayName });
});

coreRouter.get("/public/community", async (_req, res) => {
  const bdNow = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
  const day = bdNow.slice(0, 10), time = bdNow.slice(11, 16);
  const upcoming = { $or: [{ donationDate: { $gt: day } }, { donationDate: day, donationTime: { $gte: time } }] };
  const publicLocations = impactLocations.map(({ division, districts }) => ({ division, district: { $in: districts } }));
  const base: Filter<Donation> = { status: "pending", bloodGroup: { $in: groups }, $and: [{ $or: publicLocations }] };
  const projection = { bloodGroup: 1, district: 1, division: 1, donationDate: 1, donationTime: 1 };
  const [upcomingRows, featured] = await Promise.all([
    requests.find({ ...base, ...upcoming }, { projection, maxTimeMS: 5000 })
      .sort({ donationDate: 1, donationTime: 1, _id: 1 }).limit(6).toArray(),
    spotlightUsers.find({
      role: "donor", status: "active", spotlightOptIn: true,
      spotlightName: spotlightAlias, bloodGroup: { $in: groups },
      $or: publicLocations
    }, { projection: { _id: 0, spotlightName: 1, bloodGroup: 1, district: 1 }, maxTimeMS: 5000 })
      .sort({ _id: -1 }).limit(6).toArray(),
  ]);
  const remainder = 6 - upcomingRows.length;
  const pastRows = remainder > 0 ? await requests.find({
    ...base, $nor: upcoming.$or
  }, { projection, maxTimeMS: 5000 }).sort({ donationDate: -1, donationTime: -1, _id: -1 }).limit(remainder).toArray() : [];
  res.set("Cache-Control", "no-store");
  res.json({
    success: true,
    requests: [...upcomingRows, ...pastRows].map(r => ({
      id: String(r._id), bloodGroup: r.bloodGroup, district: r.district,
      division: r.division, donationDate: r.donationDate, donationTime: r.donationTime
    })),
    donors: featured.map(u => ({ displayName: u.spotlightName, bloodGroup: u.bloodGroup, district: u.district })),
    updatedAt: new Date().toISOString()
  });
});

coreRouter.use(handleError);