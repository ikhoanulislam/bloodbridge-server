# BloodBridge Server

## Project Purpose

BloodBridge is a blood donation platform that connects
blood donors with people who need blood.

## Frontend Live URL

https://bloodbridge-client-two.vercel.app/

## Repositories

Client:
https://github.com/ikhoanulislam/bloodbridge-client

Server:
https://github.com/ikhoanulislam/bloodbridge-server

## Key Features

- BetterAuth authentication
- JWT verification
- Role-based access control
- Admin, donor and volunteer management
- Blood donation request management
- Donor search
- User profile management
- Stripe test payment integration
- Funding history and statistics
- Groq AI-powered blood donation chatbot
- Donation analytics
- Contact message management
- MongoDB database integration
- API health monitoring

## Technologies and Packages

- Node.js
- Express.js
- TypeScript
- MongoDB
- BetterAuth
- @better-auth/mongo-adapter
- JOSE
- Stripe
- Helmet
- CORS
- Dotenv
- TSX

## Local Development

1. Install dependencies: npm install
2. Configure environment variables using .env.example
3. Start development server: npm run dev
4. Build for production: npm run build
5. Start production server: npm start

## Health Check

GET /api/health

## Security

Configure sensitive credentials using environment
variables. Never commit private credentials or .env files.
