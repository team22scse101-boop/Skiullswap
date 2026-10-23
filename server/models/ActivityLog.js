const mongoose = require('mongoose');

const activityLogSchema = new mongoose.Schema({
  // Who performed the action (admin user)
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  adminName: { type: String, required: true },
  adminEmail: { type: String, required: true },

  // What action was performed
  action: {
    type: String,
    required: true,
    enum: [
      // Authentication events
      'USER_LOGIN',
      'USER_LOGIN_FAILED',
      'USER_SIGNUP',
      'USER_LOGOUT',
      // User management
      'USER_BANNED',
      'USER_UNBANNED',
      'USER_VERIFIED',
      'USER_UNVERIFIED',
      'USER_PROMOTED_ADMIN',
      'USER_DEMOTED_ADMIN',
      'USER_DELETED',
      // Skill management
      'SKILL_VERIFIED',
      'SKILL_REJECTED',
      'SKILL_DELETED',
      // System / other
      'OTHER'
    ]
  },

  // Human-readable description
  description: { type: String, required: true },

  // Target entity (the user/skill being acted on)
  targetType: { type: String, enum: ['user', 'skill', 'system'], default: 'user' },
  targetId: { type: mongoose.Schema.Types.ObjectId },
  targetName: { type: String }, // e.g. username or skill name

  // Extra metadata (JSON blob for flexibility)
  metadata: { type: Object, default: {} },

  // Timestamp
  createdAt: { type: Date, default: Date.now }
});

// Index for efficient querying
activityLogSchema.index({ createdAt: -1 });
activityLogSchema.index({ adminId: 1, createdAt: -1 });
activityLogSchema.index({ action: 1 });

module.exports = mongoose.model('ActivityLog', activityLogSchema);
