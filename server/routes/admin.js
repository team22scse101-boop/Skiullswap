const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Skill = require('../models/Skill');
const Match = require('../models/Match');
const Message = require('../models/Message');
const ActivityLog = require('../models/ActivityLog');

// Admin emails that are automatically granted admin access
const ADMIN_EMAILS = [
    'admin@skillswap.com',
    'adityautsav1901@gmail.com'
];

// Middleware to check if user is admin
const isAdmin = async (req, res, next) => {
    try {
        const userId = req.headers['x-user-id'] || req.body.adminUserId || req.query.adminUserId;
        if (!userId) {
            return res.status(401).json({ message: 'No user ID provided.' });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ message: 'User not found.' });
        }

        // Check if user is admin by email or isAdmin flag
        if (!user.isAdmin && !ADMIN_EMAILS.includes(user.email.toLowerCase())) {
            return res.status(403).json({ message: 'Access denied. Admin only.' });
        }

        req.adminUser = user;
        next();
    } catch (err) {
        console.error('Admin auth error:', err);
        res.status(500).json({ message: 'Server error.' });
    }
};

// Helper: log an admin activity
const logActivity = async ({ adminUser, action, description, targetType = 'user', targetId = null, targetName = null, metadata = {} }) => {
    try {
        await ActivityLog.create({
            adminId: adminUser._id,
            adminName: adminUser.name,
            adminEmail: adminUser.email,
            action,
            description,
            targetType,
            targetId,
            targetName,
            metadata
        });
    } catch (err) {
        console.error('Failed to write activity log:', err);
    }
};

// ==================== DASHBOARD STATS ====================

// Get admin dashboard stats
router.get('/stats', isAdmin, async (req, res) => {
    try {
        const totalUsers = await User.countDocuments();
        const totalSkills = await Skill.countDocuments();
        const totalMatches = await Match.countDocuments();
        const acceptedMatches = await Match.countDocuments({ status: 'accepted' });
        const completedMatches = await Match.countDocuments({ status: 'completed' });
        const pendingVerifications = await Skill.countDocuments({
            proofUrl: { $exists: true, $ne: '' },
            $or: [
                { verificationStatus: 'pending' },
                { verificationStatus: { $exists: false } },
                { verificationStatus: null },
                { verificationStatus: '' }
            ]
        });
        const verifiedSkills = await Skill.countDocuments({ verificationStatus: 'verified' });
        const bannedUsers = await User.countDocuments({ isBanned: true });
        const totalActivityLogs = await ActivityLog.countDocuments();

        res.json({
            totalUsers,
            totalSkills,
            totalMatches,
            acceptedMatches,
            completedMatches,
            pendingVerifications,
            verifiedSkills,
            bannedUsers,
            totalActivityLogs
        });
    } catch (err) {
        console.error('Error getting stats:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// ==================== USER MANAGEMENT ====================

// Get all users with pagination
router.get('/users', isAdmin, async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const search = req.query.search || '';

        const query = search
            ? {
                $or: [
                    { name: { $regex: search, $options: 'i' } },
                    { email: { $regex: search, $options: 'i' } }
                ]
            }
            : {};

        const users = await User.find(query)
            .select('-password -debugPassword -googleTokens')
            .sort('-createdAt')
            .skip((page - 1) * limit)
            .limit(limit);

        const total = await User.countDocuments(query);

        res.json({
            users,
            pagination: {
                page,
                limit,
                total,
                pages: Math.ceil(total / limit)
            }
        });
    } catch (err) {
        console.error('Error getting users:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// Update user (verify, ban, make admin)
router.put('/users/:id', isAdmin, async (req, res) => {
    try {
        const { isAdmin: makeAdmin, isVerified, isBanned, bannedReason } = req.body;

        const user = await User.findById(req.params.id);
        if (!user) {
            return res.status(404).json({ message: 'User not found.' });
        }

        // Update fields and log each change
        if (typeof makeAdmin === 'boolean') {
            const wasAdmin = user.isAdmin;
            user.isAdmin = makeAdmin;
            if (makeAdmin !== wasAdmin) {
                await logActivity({
                    adminUser: req.adminUser,
                    action: makeAdmin ? 'USER_PROMOTED_ADMIN' : 'USER_DEMOTED_ADMIN',
                    description: `${makeAdmin ? 'Promoted' : 'Demoted'} user "${user.name}" (${user.email}) ${makeAdmin ? 'to' : 'from'} admin`,
                    targetType: 'user',
                    targetId: user._id,
                    targetName: user.name,
                    metadata: { email: user.email, makeAdmin }
                });
            }
        }
        if (typeof isVerified === 'boolean') {
            const wasVerified = user.isVerified;
            user.isVerified = isVerified;
            if (isVerified) user.verifiedAt = new Date();
            if (isVerified !== wasVerified) {
                await logActivity({
                    adminUser: req.adminUser,
                    action: isVerified ? 'USER_VERIFIED' : 'USER_UNVERIFIED',
                    description: `${isVerified ? 'Verified' : 'Unverified'} user "${user.name}" (${user.email})`,
                    targetType: 'user',
                    targetId: user._id,
                    targetName: user.name,
                    metadata: { email: user.email, isVerified }
                });
            }
        }
        if (typeof isBanned === 'boolean') {
            const wasBanned = user.isBanned;
            user.isBanned = isBanned;
            if (isBanned) {
                user.bannedAt = new Date();
                user.bannedReason = bannedReason || 'Violated terms of service';
            }
            if (isBanned !== wasBanned) {
                await logActivity({
                    adminUser: req.adminUser,
                    action: isBanned ? 'USER_BANNED' : 'USER_UNBANNED',
                    description: `${isBanned ? 'Banned' : 'Unbanned'} user "${user.name}" (${user.email})${isBanned && bannedReason ? ` – Reason: ${bannedReason}` : ''}`,
                    targetType: 'user',
                    targetId: user._id,
                    targetName: user.name,
                    metadata: { email: user.email, bannedReason: bannedReason || null }
                });
            }
        }

        await user.save();
        res.json({ message: 'User updated successfully.', user });
    } catch (err) {
        console.error('Error updating user:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// Delete user and all their data
router.delete('/users/:id', isAdmin, async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user) {
            return res.status(404).json({ message: 'User not found.' });
        }

        const userName = user.name;
        const userEmail = user.email;

        // Delete user's skills
        await Skill.deleteMany({ userId: req.params.id });

        // Delete user's matches
        await Match.deleteMany({
            $or: [{ requesterId: req.params.id }, { offererId: req.params.id }]
        });

        // Delete user's messages
        await Message.deleteMany({
            $or: [{ senderId: req.params.id }, { receiverId: req.params.id }]
        });

        // Delete user
        await User.findByIdAndDelete(req.params.id);

        await logActivity({
            adminUser: req.adminUser,
            action: 'USER_DELETED',
            description: `Deleted user "${userName}" (${userEmail}) and all associated data`,
            targetType: 'user',
            targetId: req.params.id,
            targetName: userName,
            metadata: { email: userEmail }
        });

        res.json({ message: 'User and all associated data deleted.' });
    } catch (err) {
        console.error('Error deleting user:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// ==================== SKILL VERIFICATION ====================

// Get skills pending verification
router.get('/skills/pending', isAdmin, async (req, res) => {
    try {
        // Find skills with proofUrl that aren't already verified or rejected
        const skills = await Skill.find({
            proofUrl: { $exists: true, $ne: '' },
            $or: [
                { verificationStatus: 'pending' },
                { verificationStatus: { $exists: false } },
                { verificationStatus: null },
                { verificationStatus: '' }
            ]
        })
            .populate('userId', 'name email isVerified')
            .sort('-timestamp');

        console.log(`Found ${skills.length} skills pending verification`);
        res.json(skills);
    } catch (err) {
        console.error('Error getting pending skills:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// Get all skills for admin (with filters)
router.get('/skills', isAdmin, async (req, res) => {
    try {
        const { status, category } = req.query;
        const query = {};
        if (status) query.verificationStatus = status;
        if (category) query.category = category;

        const skills = await Skill.find(query)
            .populate('userId', 'name email isVerified')
            .sort('-timestamp')
            .limit(100);

        res.json(skills);
    } catch (err) {
        console.error('Error getting skills:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// Verify or reject a skill
router.put('/skills/:id/verify', isAdmin, async (req, res) => {
    try {
        const { status } = req.body; // 'verified' or 'rejected'

        if (!['verified', 'rejected'].includes(status)) {
            return res.status(400).json({ message: 'Invalid status. Use "verified" or "rejected".' });
        }

        const skill = await Skill.findById(req.params.id).populate('userId', 'name email');
        if (!skill) {
            return res.status(404).json({ message: 'Skill not found.' });
        }

        skill.verificationStatus = status;
        if (status === 'verified') {
            skill.verifiedAt = new Date();
            skill.verifiedBy = req.adminUser._id;
        }
        await skill.save();

        // Log the activity
        await logActivity({
            adminUser: req.adminUser,
            action: status === 'verified' ? 'SKILL_VERIFIED' : 'SKILL_REJECTED',
            description: `${status === 'verified' ? 'Verified' : 'Rejected'} skill "${skill.skillName}" belonging to ${skill.userId?.name || 'Unknown'} (${skill.userId?.email || ''})`,
            targetType: 'skill',
            targetId: skill._id,
            targetName: skill.skillName,
            metadata: {
                ownerName: skill.userId?.name,
                ownerEmail: skill.userId?.email,
                skillCategory: skill.category
            }
        });

        // Notify the user
        const Notification = require('../models/Notification');
        const notification = new Notification({
            userId: skill.userId,
            type: status === 'verified' ? 'skill_verified' : 'skill_rejected',
            title: status === 'verified' ? 'Skill Verified! ✅' : 'Verification Not Approved',
            message: status === 'verified'
                ? `Your "${skill.skillName}" skill has been verified! You now have a verified badge.`
                : `Your "${skill.skillName}" skill verification was not approved. Please update your proof and try again.`,
            relatedMatchId: null
        });
        await notification.save();

        // Emit real-time notification
        const io = req.app.get('io');
        if (io) {
            io.to(skill.userId.toString()).emit('notification', notification);
        }

        res.json({ message: `Skill ${status} successfully.`, skill });
    } catch (err) {
        console.error('Error verifying skill:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// Delete a skill (admin)
router.delete('/skills/:id', isAdmin, async (req, res) => {
    try {
        const skill = await Skill.findById(req.params.id).populate('userId', 'name email');
        if (!skill) {
            return res.status(404).json({ message: 'Skill not found.' });
        }

        const skillInfo = {
            skillName: skill.skillName,
            type: skill.type,
            userName: skill.userId?.name || 'Unknown',
            userEmail: skill.userId?.email || ''
        };

        // Delete any matches associated with this skill
        await Match.deleteMany({ skillId: skill._id });

        // Delete the skill
        await Skill.findByIdAndDelete(req.params.id);

        await logActivity({
            adminUser: req.adminUser,
            action: 'SKILL_DELETED',
            description: `Deleted skill "${skillInfo.skillName}" (${skillInfo.type}) posted by ${skillInfo.userName} (${skillInfo.userEmail})`,
            targetType: 'skill',
            targetId: req.params.id,
            targetName: skillInfo.skillName,
            metadata: { ownerName: skillInfo.userName, ownerEmail: skillInfo.userEmail, type: skillInfo.type }
        });

        console.log(`Admin deleted skill: ${skillInfo.skillName} (${skillInfo.type}) from user ${skillInfo.userName}`);
        res.json({
            message: `Skill "${skillInfo.skillName}" deleted successfully.`,
            deletedSkill: skillInfo
        });
    } catch (err) {
        console.error('Error deleting skill:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// Get all skills (for admin management)
router.get('/skills/all', isAdmin, async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 50;
        const search = req.query.search || '';

        const query = search ? {
            $or: [
                { skillName: { $regex: search, $options: 'i' } },
                { description: { $regex: search, $options: 'i' } }
            ]
        } : {};

        const skills = await Skill.find(query)
            .populate('userId', 'name email')
            .sort('-timestamp')
            .skip((page - 1) * limit)
            .limit(limit);

        const total = await Skill.countDocuments(query);

        res.json({
            skills,
            total,
            page,
            pages: Math.ceil(total / limit)
        });
    } catch (err) {
        console.error('Error getting all skills:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// ==================== ACTIVITY LOGS ====================

// Get activity logs with pagination and filtering
router.get('/activity-logs', isAdmin, async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 30;
        const action = req.query.action || '';
        const adminId = req.query.adminId || '';
        const search = req.query.search || '';

        const query = {};
        if (action) query.action = action;
        if (adminId) query.adminId = adminId;
        if (search) {
            query.$or = [
                { description: { $regex: search, $options: 'i' } },
                { adminName: { $regex: search, $options: 'i' } },
                { targetName: { $regex: search, $options: 'i' } }
            ];
        }

        const logs = await ActivityLog.find(query)
            .sort('-createdAt')
            .skip((page - 1) * limit)
            .limit(limit);

        const total = await ActivityLog.countDocuments(query);

        res.json({
            logs,
            pagination: {
                page,
                limit,
                total,
                pages: Math.ceil(total / limit)
            }
        });
    } catch (err) {
        console.error('Error getting activity logs:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// Export activity logs as CSV
router.get('/activity-logs/export', isAdmin, async (req, res) => {
    try {
        const action = req.query.action || '';
        const search = req.query.search || '';

        const query = {};
        if (action) query.action = action;
        if (search) {
            query.$or = [
                { description: { $regex: search, $options: 'i' } },
                { adminName: { $regex: search, $options: 'i' } },
                { targetName: { $regex: search, $options: 'i' } }
            ];
        }

        const logs = await ActivityLog.find(query).sort('-createdAt').limit(5000);

        // Build CSV
        const header = 'Timestamp,Admin Name,Admin Email,Action,Description,Target Name,Target Type,IP\n';
        const rows = logs.map(log => {
            const ip = log.metadata?.ip || '';
            const escape = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
            return [
                escape(new Date(log.createdAt).toISOString()),
                escape(log.adminName),
                escape(log.adminEmail),
                escape(log.action),
                escape(log.description),
                escape(log.targetName || ''),
                escape(log.targetType || ''),
                escape(ip)
            ].join(',');
        }).join('\n');

        const csv = header + rows;
        const filename = `activity-logs-${new Date().toISOString().slice(0, 10)}.csv`;

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(csv);
    } catch (err) {
        console.error('Error exporting activity logs:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// Get activity log summary (counts per action)
router.get('/activity-logs/summary', isAdmin, async (req, res) => {
    try {
        const summary = await ActivityLog.aggregate([
            { $group: { _id: '$action', count: { $sum: 1 }, lastOccurrence: { $max: '$createdAt' } } },
            { $sort: { count: -1 } }
        ]);
        const total = await ActivityLog.countDocuments();
        res.json({ summary, total });
    } catch (err) {
        console.error('Error getting activity log summary:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// Clear activity logs (with optional action filter)
router.delete('/activity-logs', isAdmin, async (req, res) => {
    try {
        const { action } = req.query;
        const query = action ? { action } : {};
        const result = await ActivityLog.deleteMany(query);

        // Log that clear happened (only if clearing all, not filtered)
        if (!action) {
            await logActivity({
                adminUser: req.adminUser,
                action: 'OTHER',
                description: `Cleared all activity logs (${result.deletedCount} entries deleted)`,
                targetType: 'system',
                metadata: { deletedCount: result.deletedCount }
            });
        }

        res.json({ message: `Deleted ${result.deletedCount} log entries.`, deletedCount: result.deletedCount });
    } catch (err) {
        console.error('Error clearing activity logs:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

// ==================== CHECK ADMIN STATUS ====================


// Check if current user is admin
router.get('/check', async (req, res) => {
    try {
        const userId = req.headers['x-user-id'] || req.query.userId;
        if (!userId) {
            return res.json({ isAdmin: false });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.json({ isAdmin: false });
        }

        const isAdminUser = user.isAdmin || ADMIN_EMAILS.includes(user.email.toLowerCase());

        // Auto-set isAdmin flag for admin emails
        if (isAdminUser && !user.isAdmin) {
            user.isAdmin = true;
            await user.save();
        }

        res.json({ isAdmin: isAdminUser });
    } catch (err) {
        console.error('Error checking admin:', err);
        res.json({ isAdmin: false });
    }
});

// ==================== USER VERIFICATION REQUESTS ====================

// User requests verification (sends notification to admin)
router.post('/verification-request', async (req, res) => {
    try {
        const { userId } = req.body;

        if (!userId) {
            return res.status(400).json({ message: 'User ID required.' });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ message: 'User not found.' });
        }

        if (user.isVerified) {
            return res.json({ message: 'You are already verified!' });
        }

        // Check if user already requested recently (within 24 hours)
        if (user.verificationRequestedAt) {
            const hoursSinceRequest = (Date.now() - new Date(user.verificationRequestedAt).getTime()) / (1000 * 60 * 60);
            if (hoursSinceRequest < 24) {
                return res.json({ message: 'Verification request already sent. Please wait for admin review.' });
            }
        }

        // Mark that user requested verification
        user.verificationRequestedAt = new Date();
        await user.save();

        // Create notification for admin
        const Notification = require('../models/Notification');

        // Find admin users to notify
        const adminUsers = await User.find({
            $or: [
                { isAdmin: true },
                { email: { $in: ADMIN_EMAILS } }
            ]
        });

        // Send notification to all admins
        for (const admin of adminUsers) {
            const notification = new Notification({
                userId: admin._id,
                type: 'match_request', // Using existing enum type
                title: '🔒 Verification Request',
                message: `${user.name} (${user.email}) is requesting account verification.`,
                relatedUserId: user._id
            });
            await notification.save();

            // Emit real-time notification
            const io = req.app.get('io');
            if (io) {
                io.to(admin._id.toString()).emit('notification', notification);
            }
        }

        console.log(`Verification request from ${user.name} (${user.email}) sent to ${adminUsers.length} admins`);
        res.json({ message: 'Verification request sent! An admin will review your account soon.' });
    } catch (err) {
        console.error('Error processing verification request:', err);
        res.status(500).json({ message: 'Server error.' });
    }
});

module.exports = router;
