// server/server.js
import 'dotenv/config';
import express from 'express';
import connectDB from './config/db.js';
import bootstrapAdmin from './config/bootstrapAdmin.js';
import cors from 'cors';
import userRoutes from './routes/api/users.js';
import bookingRoutes from './routes/api/bookings.js';
import aadharRoute from "./routes/api/aadhar.js";
import otpRoutes from './routes/api/otp.js';
import portfolioRoutes from './routes/api/portfolio.js';
import paymentRoutes from './routes/api/payments.js';
import { getJwtSecret } from './config/jwt.js';
const app = express();
const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:5173')
  .split(',')
  .map((origin) => {
    const trimmedOrigin = origin.trim();
    return trimmedOrigin.startsWith('http') ? trimmedOrigin : `https://${trimmedOrigin}`;
  })
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`Origin ${origin} is not allowed by CORS.`));
  },
}));
app.use(express.json());
 
app.get('/', (req, res) => {
  res.send('Backend server chal raha hai!');
});
app.use('/api/users', userRoutes);
app.use('/api/bookings', bookingRoutes);
app.use("/api/aadhaar", aadharRoute);
app.use('/api/otp', otpRoutes);
app.use('/api/portfolio', portfolioRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/uploads', express.static('uploads'));
const PORT = process.env.PORT || 5000;

const startServer = async () => {
  getJwtSecret();
  await connectDB();
  await bootstrapAdmin();

  app.listen(PORT, () => {
    console.log(`Server port ${PORT} par shuru ho gaya hai.`);
  });
};

startServer().catch((error) => {
  console.error('Server startup failed:', error.message);
  process.exit(1);
});



