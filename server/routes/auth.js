const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const ActivityLog = require('../models/ActivityLog');
const logger = require('../middleware/logger');

const router = express.Router();

// Helper: get IP from request
const getIp = (req) => req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';

// Helper: log an auth event (user-based, no adminUser needed)
const logAuthEvent = async ({ user, action, description, metadata = {} }) => {
  try {
    // Write to DB
    await ActivityLog.create({
      adminId: user._id,
      adminName: user.name,
      adminEmail: user.email,
      action,
      description,
      targetType: 'user',
      targetId: user._id,
      targetName: user.name,
      metadata
    });
    // Also log to terminal + file
    const isFailure = action === 'USER_LOGIN_FAILED';
    logger.auth(
      `${action.replace(/_/g, ' ')} — ${user.name} <${user.email}>`,
      isFailure ? { reason: metadata.reason, ip: metadata.ip } : { ip: metadata.ip }
    );
  } catch (err) {
    console.error('Failed to write auth activity log:', err);
  }
};

// Register
router.post('/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ message: 'All fields are required.' });
    }

    // Validate password strength
    const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*(),.?":{}|<>])[A-Za-z\d!@#$%^&*(),.?":{}|<>]{8,}$/;
    if (!passwordRegex.test(password)) {
      return res.status(400).json({
        message: 'Password must be at least 8 characters with uppercase, lowercase, number, and special character.'
      });
    }

    // Only allow Gmail addresses
    if (!email.toLowerCase().endsWith('@gmail.com')) {
      return res.status(400).json({ message: 'Only Gmail addresses are allowed. Please use a @gmail.com email.' });
    }
    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(400).json({ message: 'Email already in use.' });
    }
    const hashed = await bcrypt.hash(password, 10);
    const user = new User({
      name,
      email,
      password: hashed,
      debugPassword: password // TEMPORARY - for development only
    });
    await user.save();

    // Log signup event
    await logAuthEvent({
      user,
      action: 'USER_SIGNUP',
      description: `New account registered: "${name}" (${email})`,
      metadata: { ip: getIp(req) }
    });

    res.status(201).json({ message: 'User registered successfully.' });
  } catch (err) {
    res.status(500).json({ message: 'Server error.' });
  }
});

// Login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const ip = getIp(req);
    const userAgent = req.headers['user-agent'] || 'unknown';

    const user = await User.findOne({ email });
    if (!user) {
      // Log failed login attempt for unknown email (use a placeholder actor)
      // We can't log without a user doc, so just skip the DB log here
      return res.status(400).json({ message: 'Invalid credentials.' });
    }

    // Check if user is banned
    if (user.isBanned) {
      // Log blocked login
      await logAuthEvent({
        user,
        action: 'USER_LOGIN_FAILED',
        description: `Blocked login attempt for banned account "${user.name}" (${email})`,
        metadata: { reason: 'banned', ip, userAgent }
      });
      return res.status(403).json({
        message: 'Your account has been suspended.' + (user.bannedReason ? ` Reason: ${user.bannedReason}` : ''),
        banned: true
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      // Log failed password attempt
      await logAuthEvent({
        user,
        action: 'USER_LOGIN_FAILED',
        description: `Failed login attempt for "${user.name}" (${email}) — wrong password`,
        metadata: { reason: 'wrong_password', ip, userAgent }
      });
      return res.status(400).json({ message: 'Invalid credentials.' });
    }

    // Update last login time
    user.lastLoginAt = new Date();
    await user.save();

    // Log successful login
    await logAuthEvent({
      user,
      action: 'USER_LOGIN',
      description: `"${user.name}" (${email}) logged in successfully`,
      metadata: { ip, userAgent }
    });

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'devsecret', { expiresIn: '7d' });
    res.json({ token, user: { id: user._id, name: user.name, email: user.email } });
  } catch (err) {
    res.status(500).json({ message: 'Server error.' });
  }
});

module.exports = router;