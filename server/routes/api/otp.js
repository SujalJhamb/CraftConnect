import express from 'express';
import twilio from 'twilio';
import crypto from 'crypto';
import OTP from '../../models/OTP.js';
import auth from '../../middleware/auth.js';

const router = express.Router();

const getSmsFailureMessage = (code) => {
  const messages = {
    '20003': 'Twilio authentication failed. Check the Account SID and Auth Token configuration.',
    '21211': 'The destination phone number is invalid. Check the number and country code.',
    '21408': 'SMS is not enabled for this destination country in Twilio geographic permissions.',
    '21606': 'The configured sender is invalid or is not available for this Twilio account.',
    '21608': 'This Twilio trial account can send only to verified destination numbers.',
    '572006': 'This Twilio trial account rejects Craft Connect’s custom SMS body. Upgrade the account for custom messages, or use Twilio Verify with a configured Verification Service.',
  };

  return messages[String(code)] || `Twilio could not send the SMS. Check the Twilio console${code ? ` (error ${code})` : ''}.`;
};

// Twilio client initialization
const twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

const getVerifyService = () => {
  const serviceSid = process.env.TWILIO_VERIFY_SERVICE_SID;
  if (!serviceSid) {
    throw new Error('TWILIO_VERIFY_SERVICE_SID is not configured.');
  }
  return twilioClient.verify.v2.services(serviceSid);
};

// Generate 6-digit OTP
const generateOTP = () => {
  return Math.floor(100000 + Math.random() * 900000).toString();
};


// Validate Indian mobile number
const isValidIndianMobile = (phone) => {
  const indianMobileRegex = /^[6-9]\d{9}$/;
  return indianMobileRegex.test(phone.replace(/\D/g, ''));
};

// Format phone number to international format
const formatPhoneNumber = (phone) => {
  const cleaned = phone.replace(/\D/g, '');
  if (cleaned.length === 10) {
    return `+91${cleaned}`;
  }
  return cleaned.startsWith('91') ? `+${cleaned}` : `+91${cleaned}`;
};

const sendOTP = async (req, res) => {
  try {
    const { phoneNumber, purpose = 'AADHAAR_VERIFICATION' } = req.body;

    if (!phoneNumber) {
      return res.status(400).json({ msg: 'Phone number is required' });
    }

    // Validate phone number
    if (!isValidIndianMobile(phoneNumber)) {
      return res.status(400).json({ msg: 'Invalid Indian mobile number' });
    }

    const formattedPhone = formatPhoneNumber(phoneNumber);
    
    if (process.env.NODE_ENV === 'development') {
      const recentOTP = await OTP.findOne({
        phoneNumber: formattedPhone,
        purpose,
        createdAt: { $gt: new Date(Date.now() - 60000) }
      });

      if (recentOTP) {
        return res.status(429).json({
          msg: 'Please wait 1 minute before requesting another OTP',
          remainingTime: Math.ceil((60000 - (Date.now() - recentOTP.createdAt)) / 1000)
        });
      }

      const otp = generateOTP();
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      await OTP.create({ phoneNumber: formattedPhone, otp, purpose, expiresAt });
      console.log(`🔐 OTP for ${formattedPhone}: ${otp}`);
      return res.json({
        success: true,
        msg: 'OTP sent successfully (Check console for development)',
        phoneNumber: formattedPhone,
        // Only in development
        devOTP: otp
      });
    }

    if (!process.env.TWILIO_VERIFY_SERVICE_SID) {
      return res.status(503).json({
        msg: 'Twilio Verify is not configured. Set TWILIO_VERIFY_SERVICE_SID in the server environment.',
        error: 'VERIFY_SERVICE_NOT_CONFIGURED'
      });
    }

    try {
      const verification = await getVerifyService().verifications.create({
        to: formattedPhone,
        channel: 'sms'
      });

      return res.json({
        success: true,
        msg: 'OTP sent successfully to your mobile number',
        phoneNumber: formattedPhone,
        status: verification.status
      });
    } catch (twilioError) {
      const providerCode = twilioError.code;
      console.error('Twilio Verify send failed:', {
        code: providerCode,
        status: twilioError.status,
      });

      return res.status(502).json({
        msg: getSmsFailureMessage(providerCode),
        error: 'VERIFY_SEND_FAILED',
        providerCode,
      });
    }

  } catch (error) {
    console.error('Send OTP Error:', error.message);
    res.status(500).json({ msg: 'Internal server error' });
  }
};

// ========================
// 1. SEND OTP
// ========================
router.post('/send-otp', sendOTP);

// ========================
// 2️⃣ VERIFY OTP
// ========================
router.post('/verify-otp', async (req, res) => {
  try {
    const { phoneNumber, otp, purpose = 'AADHAAR_VERIFICATION' } = req.body;

    if (!phoneNumber || !otp) {
      return res.status(400).json({ msg: 'Phone number and OTP are required' });
    }

    const formattedPhone = formatPhoneNumber(phoneNumber);

    if (!isValidIndianMobile(phoneNumber)) {
      return res.status(400).json({ msg: 'Invalid Indian mobile number' });
    }

    if (process.env.NODE_ENV !== 'development') {
      if (!process.env.TWILIO_VERIFY_SERVICE_SID) {
        return res.status(503).json({
          msg: 'Twilio Verify is not configured. Set TWILIO_VERIFY_SERVICE_SID in the server environment.',
          error: 'VERIFY_SERVICE_NOT_CONFIGURED'
        });
      }

      try {
        const verificationCheck = await getVerifyService().verificationChecks.create({
          to: formattedPhone,
          code: otp.toString()
        });

        if (verificationCheck.status !== 'approved') {
          return res.status(400).json({
            msg: 'Invalid or expired OTP',
            error: 'INVALID_OR_EXPIRED_OTP'
          });
        }

        return res.json({
          success: true,
          msg: 'OTP verified successfully',
          phoneNumber: formattedPhone,
          verified: true
        });
      } catch (twilioError) {
        console.error('Twilio Verify check failed:', {
          code: twilioError.code,
          status: twilioError.status,
        });
        return res.status(502).json({
          msg: 'Twilio Verify could not check this code. Try sending a new code.',
          error: 'VERIFY_CHECK_FAILED',
          providerCode: twilioError.code
        });
      }
    }

    const otpRecord = await OTP.findOne({
      phoneNumber: formattedPhone,
      purpose,
      isUsed: false,
      expiresAt: { $gt: new Date() }
    }).sort({ createdAt: -1 }); // Get latest OTP

    if (!otpRecord) {
      return res.status(400).json({ 
        msg: 'Invalid or expired OTP',
        error: 'OTP_NOT_FOUND'
      });
    }

    // Check attempts limit
    if (otpRecord.attempts >= 3) {
      await OTP.deleteOne({ _id: otpRecord._id });
      return res.status(400).json({
        msg: 'Too many invalid attempts. Please request a new OTP.',
        error: 'MAX_ATTEMPTS_EXCEEDED'
      });
    }

    // Verify OTP
    if (otpRecord.otp !== otp.toString()) {
      // Increment attempts
      await OTP.updateOne(
        { _id: otpRecord._id },
        { $inc: { attempts: 1 } }
      );

      return res.status(400).json({
        msg: `Invalid OTP. ${2 - otpRecord.attempts} attempts remaining.`,
        error: 'INVALID_OTP',
        attemptsLeft: 2 - otpRecord.attempts
      });
    }

    // OTP is valid - mark as used
    await OTP.updateOne(
      { _id: otpRecord._id },
      { isUsed: true }
    );

    res.json({
      success: true,
      msg: 'OTP verified successfully',
      phoneNumber: formattedPhone,
      verified: true
    });

  } catch (error) {
    console.error('Verify OTP Error:', error);
    res.status(500).json({ msg: 'Internal server error' });
  }
});

// ========================
// 3. RESEND OTP
// ========================
router.post('/resend-otp', async (req, res) => {
  try {
    const { phoneNumber, purpose = 'AADHAAR_VERIFICATION' } = req.body;

    if (!phoneNumber) {
      return res.status(400).json({ msg: 'Phone number is required' });
    }

    const formattedPhone = formatPhoneNumber(phoneNumber);

    if (process.env.NODE_ENV === 'development') {
      await OTP.deleteMany({ phoneNumber: formattedPhone, purpose });
    }

    return sendOTP(req, res);

  } catch (error) {
    console.error('Resend OTP Error:', error);
    res.status(500).json({ msg: 'Internal server error' });
  }
});

router.post('/verify-otp-complete', auth, async (req, res) => {
  try {
    const { phoneNumber } = req.body;

    const formattedPhone = formatPhoneNumber(phoneNumber);

    // Update user fields
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { 
        mobileNumber: formattedPhone,
        mobileVerified: true
      },
      { new: true }
    ).select('-password');

    res.json({
      success: true,
      msg: 'Mobile number verified and updated in user profile!',
      user
    });

  } catch (error) {
    console.error("Error linking OTP to user:", error);
    res.status(500).json({ msg: 'Internal server error' });
  }
});

export default router;