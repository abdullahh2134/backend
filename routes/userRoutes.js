import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import User from '../models/users.js';
import nodemailer from 'nodemailer';
import crypto from 'crypto';

const router = express.Router();


const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, 
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({
      message: 'Too many authentication attempts from this IP, please try again in 15 minutes.',
      retryAfter: Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000)
    });
  }
});

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const validatePassword = (password) => {
  if (!password || password.length < 8) {
    return { valid: false, message: 'Password must be at least 8 characters long' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one uppercase letter' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one lowercase letter' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one number' };
  }
  return { valid: true };
};

function generateSixDigitCode() {
    return Math.floor(100000 + Math.random() * 900000).toString();
}


let transporter = null;

if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
    transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_PASS
        }
    });
}

async function sendEmail({ to, subject, html, text }) {
    if (!transporter) {
        console.error('Email not configured: EMAIL_USER and EMAIL_PASS must be set in .env');
        throw new Error('Email service not configured');
    }
    
    try {
        const mailOptions = {
            from: process.env.EMAIL_USER,
            to,
            subject,
            html,
            text: text || html.replace(/<[^>]*>/g, '') 
        };
        return await transporter.sendMail(mailOptions);
    } catch (error) {
        console.error('Email sending error:', error);
        throw error;
    }
}

router.post('/forgot-password', async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) return res.status(400).json({ message: "Email required." });
        
        const user = await User.findOne({ email });
        if (!user) {
            // Don't reveal if email exists for security
            return res.status(200).json({ message: "If the email is registered, instructions sent." });
        }
        
        const code = generateSixDigitCode();
        user.resetPasswordToken = code;
        user.resetPasswordExpire = Date.now() + 60*60*1000; // 1 hour
        await user.save();
        
        // Create email with code in plain text for mobile apps
        const resetUrl = process.env.FRONTEND_URL 
            ? `${process.env.FRONTEND_URL}/reset-password?token=${code}&email=${encodeURIComponent(email)}`
            : null;
        
        const emailHtml = `
            <div style="font-family: Arial, sans-serif; padding: 20px;">
                <h2 style="color: #F9B233;">Password Reset Request</h2>
                <p>You requested a password reset for your Bestax account.</p>
                <p><strong>Your reset code is:</strong></p>
                <div style="background-color: #f5f5f5; padding: 20px; border-radius: 8px; margin: 20px 0; text-align: center;">
                    <span style="font-family: monospace; font-size: 32px; font-weight: bold; color: #F9B233; letter-spacing: 8px;">
                        ${code}
                    </span>
                </div>
                <p>Enter this 6-digit code in the reset password screen along with your email address.</p>
                <p><strong>This code expires in 1 hour.</strong></p>
                ${resetUrl ? `<p>Or click this link: <a href="${resetUrl}">Reset Password</a></p>` : ''}
                <p>If you didn't request this, please ignore this email.</p>
            </div>
        `;
        
        const emailText = `
Password Reset Request

You requested a password reset for your Bestax account.

Your reset code is: ${code}

Enter this 6-digit code in the reset password screen along with your email address.

This code expires in 1 hour.

If you didn't request this, please ignore this email.
        `;
        
        try {
            await sendEmail({
                to: email,
                subject: 'Reset your Bestax password',
                html: emailHtml,
                text: emailText
            });
            res.json({ message: "If the email is registered, instructions sent." });
        } catch (emailError) {
            console.error('Failed to send email:', emailError);
            res.status(500).json({ 
                message: "Email service error. Please contact support.",
                error: process.env.NODE_ENV === 'development' ? emailError.message : undefined
            });
        }
    } catch (error) {
        console.error('Forgot password error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// POST /reset-password (with token, new password)
router.post('/reset-password', async (req, res) => {
    const { email, token, password } = req.body;
    if (!email || !token || !password) return res.status(400).json({ message: 'All fields required.' });
    const user = await User.findOne({ email, resetPasswordToken: token, resetPasswordExpire: { $gt: Date.now() } });
    if (!user) return res.status(400).json({ message: 'Invalid or expired code.' });
    user.password = await bcrypt.hash(password, 10);
    user.resetPasswordToken = undefined;
    user.resetPasswordExpire = undefined;
    await user.save();
    res.json({ message: 'Password reset successful.' });
});

// POST /verify-request (send token to email, only if not verified)
router.post('/verify-request', async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) return res.status(400).json({ message: 'Email required.' });
        
        const user = await User.findOne({ email });
        if (!user) {
            // Don't reveal if email exists for security
            return res.status(200).json({ message: 'If registered, verification sent.' });
        }
        if (user.isVerified) {
            return res.status(200).json({ message: 'Email already verified.' });
        }
        
        const code = generateSixDigitCode();
        user.verifyEmailToken = code;
        user.verifyEmailExpire = Date.now() + 60*60*1000; // 1 hour
        await user.save();
        
        // Create email with code in plain text for mobile apps
        const verifyUrl = process.env.FRONTEND_URL 
            ? `${process.env.FRONTEND_URL}/verify-email?token=${code}&email=${encodeURIComponent(email)}`
            : null;
        
        const emailHtml = `
            <div style="font-family: Arial, sans-serif; padding: 20px;">
                <h2 style="color: #F9B233;">Verify Your Email</h2>
                <p>Thank you for signing up for Bestax! Please verify your email address.</p>
                <p><strong>Your verification code is:</strong></p>
                <div style="background-color: #f5f5f5; padding: 20px; border-radius: 8px; margin: 20px 0; text-align: center;">
                    <span style="font-family: monospace; font-size: 32px; font-weight: bold; color: #F9B233; letter-spacing: 8px;">
                        ${code}
                    </span>
                </div>
                <p>Enter this 6-digit code in the verification screen along with your email address.</p>
                <p><strong>This code expires in 1 hour.</strong></p>
                ${verifyUrl ? `<p>Or click this link: <a href="${verifyUrl}">Verify Email</a></p>` : ''}
                <p>If you didn't sign up for this account, please ignore this email.</p>
            </div>
        `;
        
        const emailText = `
Verify Your Email

Thank you for signing up for Bestax! Please verify your email address.

Your verification code is: ${code}

Enter this 6-digit code in the verification screen along with your email address.

This code expires in 1 hour.

If you didn't sign up for this account, please ignore this email.
        `;
        
        try {
            await sendEmail({
                to: email,
                subject: 'Verify your Bestax email',
                html: emailHtml,
                text: emailText
            });
            res.json({ message: 'Verification email sent.' });
        } catch (emailError) {
            console.error('Failed to send email:', emailError);
            res.status(500).json({ 
                message: "Email service error. Please contact support.",
                error: process.env.NODE_ENV === 'development' ? emailError.message : undefined
            });
        }
    } catch (error) {
        console.error('Verify request error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// POST /verify-email (with token)
router.post('/verify-email', async (req, res) => {
    const { email, token } = req.body;
    if (!email || !token) return res.status(400).json({ message: 'Missing email or code.' });
    const user = await User.findOne({ email, verifyEmailToken: token, verifyEmailExpire: { $gt: Date.now() } });
    if (!user) return res.status(400).json({ message: 'Invalid or expired code.' });
    user.isVerified = true;
    user.verifyEmailToken = undefined;
    user.verifyEmailExpire = undefined;
    await user.save();
    res.json({ message: 'Email verified. You can now log in.' });
});

// ---------------- SIGNUP ----------------
router.post('/users/signup', authRateLimiter, async (req, res) => {
  const { name, email, password, phone } = req.body;

  // Validate required fields
  if (!name || !email || !password || !phone) {
    return res.status(400).json({ message: 'All fields are required' });
  }

  // Validate email format
  if (!emailRegex.test(email)) {
    return res.status(400).json({ message: 'Invalid email format' });
  }

  // Validate password strength
  const passwordValidation = validatePassword(password);
  if (!passwordValidation.valid) {
    return res.status(400).json({ message: passwordValidation.message });
  }

  // Validate phone number in strict international format
  const phoneRegex = /^\+[1-9]\d{9,14}$/;
  if (!phoneRegex.test(phone)) {
    return res.status(400).json({ message: 'Phone number must be in international format, e.g. +447438615378' });
  }

  try {
    const existingUser = await User.findOne({ email });
    if (existingUser) return res.status(400).json({ message: 'User already exists' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = await User.create({ name, email, password: hashedPassword, phone });

    // Don't send password hash in response
    const userResponse = {
      id: newUser._id,
      name: newUser.name,
      email: newUser.email,
      phone: newUser.phone,
      isVerified: newUser.isVerified
    };

    res.status(201).json({ message: 'User created', user: userResponse });
  } catch (err) {
    if (process.env.NODE_ENV === 'development') {
      console.error('Signup error:', err);
    }
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------------- LOGIN ----------------
router.post('/login', authRateLimiter, async (req, res) => {
  const { email, password } = req.body;

  // Validate required fields
  if (!email || !password) {
    return res.status(400).json({ message: 'Email and password are required' });
  }

  // Validate email format
  if (!emailRegex.test(email)) {
    return res.status(400).json({ message: 'Invalid email format' });
  }

  try {
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: 'Invalid email or password' });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(400).json({ message: 'Invalid email or password' });

    const token = jwt.sign(
      { id: user._id, email: user.email }, 
      process.env.JWT_SECRET, 
      { expiresIn: '7d' }
    );
    
    // Don't send password hash in response
    const userResponse = {
      id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      isVerified: user.isVerified,
      role: user.role
    };
    
    res.json({ message: 'Login successful', token, user: userResponse });
  } catch (err) {
    if (process.env.NODE_ENV === 'development') {
      console.error('Login error:', err);
    }
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------------- GET CURRENT USER ----------------
// Export auth middleware for use in other routes
export const authMiddleware = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ message: 'No token provided' });

  const token = authHeader.split(' ')[1]; // Bearer <token>
  if (!token) return res.status(401).json({ message: 'No token provided' });

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.userId = decoded.id;
    req.userEmail = decoded.email;
    
    next();
  } catch (err) {
    console.error('Token verification failed:', err.message);
    res.status(401).json({ message: 'Invalid or expired token' });
  }
};

router.get('/me', authMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.userId).select('-password');
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    
    res.json(user);
  } catch (err) {
    console.error('Error in /me endpoint:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

router.post('/logout', authMiddleware, async (req, res) => {
  try {
    res.json({ message: 'Logout successful' });
  } catch (err) {
    if (process.env.NODE_ENV === 'development') {
      console.error('Logout error:', err);
    }
    res.status(500).json({ message: 'Logout failed' });
  }
});

export default router;