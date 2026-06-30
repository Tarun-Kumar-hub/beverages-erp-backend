// Key Idea:
// Protect routes using auth + role middleware

import express from "express";
import { authMiddleware, authorizeRoles } from "../middleware/auth.js";
import { pool } from "../config/db.js";

const router = express.Router();

// Test admin route
router.get(
  "/dashboard",
  authMiddleware,
  authorizeRoles("admin"),
  (req, res) => {
    res.json({
      message: "Welcome Admin 🚀",
      user: req.user,
    });
  },
);

// Promote user (admin only)
router.put(
  "/promote",
  authMiddleware,
  authorizeRoles("admin"),
  async (req, res) => {
    try {
      const { userId, role } = req.body;

      await pool.query("UPDATE users SET role = $1 WHERE id = $2", [
        role,
        userId,
      ]);

      res.json({ message: "User role updated successfully" });
    } catch (err) {
      res.status(500).json({ message: "Error updating role" });
    }
  },
);

export default router;

/*
Time Complexity:
O(1)

Space Complexity:
O(1)
*/
