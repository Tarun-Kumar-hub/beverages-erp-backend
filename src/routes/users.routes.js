import express from "express";
import { pool } from "../config/db.js";
import { authMiddleware, authorizeRoles } from "../middleware/auth.js";
import { blockDemoUser } from "../middleware/demo.js";

import Joi from "joi";
const roleSchema = Joi.object({
  role: Joi.string().valid("admin", "manager", "staff").required(),
});
const router = express.Router();

router.get("/", authMiddleware, authorizeRoles("admin"), async (req, res) => {
  try {
    const { page = 1, limit = 10, search = "" } = req.query;

    const pageNum = Number(page);
    const limitNum = Number(limit);
    const offset = (pageNum - 1) * limitNum;

    const values = [];
    let whereClause = "";

    if (search) {
      values.push(`%${search}%`);

      whereClause = `
          WHERE
            full_name ILIKE $1
            OR email ILIKE $1
        `;
    }

    const [usersResult, countResult] = await Promise.all([
      pool.query(
        `
          SELECT
            id,
            full_name,
            email,
            role,
            is_active,
            created_at

          FROM users

          ${whereClause}

          ORDER BY created_at DESC

          LIMIT $${values.length + 1}
          OFFSET $${values.length + 2}
          `,
        [...values, limitNum, offset],
      ),

      pool.query(
        `
          SELECT COUNT(*) AS total

          FROM users

          ${whereClause}
          `,
        values,
      ),
    ]);

    const total = Number(countResult.rows[0].total);

    res.json({
      success: true,

      users: usersResult.rows,

      page: pageNum,
      limit: limitNum,

      total,
      totalPages: Math.ceil(total / limitNum),
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: "Failed to fetch users",
    });
  }
});

router.get(
  "/pending",
  authMiddleware,
  authorizeRoles("admin"),
  async (req, res) => {
    try {
      const result = await pool.query(
        `
        SELECT
          id,
          full_name,
          email,
          role,
          created_at
        FROM users
        WHERE is_active = false
        ORDER BY created_at DESC
        `,
      );

      res.json({
        success: true,
        users: result.rows,
      });
    } catch (err) {
      console.error(err);

      res.status(500).json({
        success: false,
        message: "Failed to fetch pending users",
      });
    }
  },
);

router.patch(
  "/:id/approve",
  authMiddleware,
  authorizeRoles("admin"),
  blockDemoUser,
  async (req, res) => {
    try {
      const { id } = req.params;

      const result = await pool.query(
        `
        UPDATE users
        SET
          is_active = true,
          updated_at = NOW()
        WHERE id = $1
AND is_active = false
        RETURNING
          id,
          full_name,
          email,
          role,
          is_active
        `,
        [id],
      );

      if (!result.rows.length) {
        return res.status(404).json({
          success: false,
          message: "User not found or already approved",
        });
      }
      res.json({
        success: true,
        message: "User approved successfully",
        user: result.rows[0],
      });
    } catch (err) {
      console.error(err);

      res.status(500).json({
        success: false,
        message: "Failed to approve user",
      });
    }
  },
);

router.patch(
  "/:id/role",
  authMiddleware,
  authorizeRoles("admin"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { id } = req.params;

      const { error, value } = roleSchema.validate(req.body);

      if (error) {
        return res.status(400).json({
          success: false,
          message: error.details[0].message,
        });
      }

      await client.query("BEGIN");

      // Lock target user
      const targetUserResult = await client.query(
        `
        SELECT
          id,
          full_name,
          email,
          role,
          is_active
        FROM users
        WHERE id = $1
        FOR UPDATE
        `,
        [id],
      );

      if (!targetUserResult.rows.length) {
        await client.query("ROLLBACK");

        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      const targetUser = targetUserResult.rows[0];

      // Prevent changing own role
      if (targetUser.id === req.user.id) {
        await client.query("ROLLBACK");

        return res.status(400).json({
          success: false,
          message: "You cannot change your own role",
        });
      }

      // Same role check
      if (targetUser.role === value.role) {
        await client.query("ROLLBACK");

        return res.status(400).json({
          success: false,
          message: `User is already ${value.role}`,
        });
      }

      // Prevent removing last admin
      if (targetUser.role === "admin" && value.role !== "admin") {
        const adminCount = await client.query(
          `
          SELECT COUNT(*)::int AS count
          FROM users
          WHERE role = 'admin'
          AND is_active = true
          `,
        );

        if (adminCount.rows[0].count <= 1) {
          await client.query("ROLLBACK");

          return res.status(400).json({
            success: false,
            message: "Cannot remove the last admin",
          });
        }
      }

      const updatedUser = await client.query(
        `
        UPDATE users
        SET
          role = $1,
          updated_at = NOW()
        WHERE id = $2
        RETURNING
          id,
          full_name,
          email,
          role,
          is_active
        `,
        [value.role, id],
      );

      // Future audit log
      /*
      await client.query(
        `
        INSERT INTO audit_logs
        (
          user_id,
          action,
          entity,
          entity_id
        )
        VALUES ($1,$2,$3,$4)
        `,
        [
          req.user.id,
          'change_role',
          'user',
          id
        ]
      );
      */

      await client.query("COMMIT");

      res.json({
        success: true,
        message: `Role changed from ${targetUser.role} to ${value.role}`,
        user: updatedUser.rows[0],
      });
    } catch (err) {
      await client.query("ROLLBACK");

      console.error(err);

      res.status(500).json({
        success: false,
        message: "Failed to update role",
      });
    } finally {
      client.release();
    }
  },
);

router.patch(
  "/:id/deactivate",
  authMiddleware,
  authorizeRoles("admin"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { id } = req.params;

      await client.query("BEGIN");

      // Lock target user
      const userResult = await client.query(
        `
        SELECT
          id,
          full_name,
          email,
          role,
          is_active
        FROM users
        WHERE id = $1
        FOR UPDATE
        `,
        [id],
      );

      if (!userResult.rows.length) {
        await client.query("ROLLBACK");

        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      const targetUser = userResult.rows[0];

      // Prevent self-deactivation
      if (targetUser.id === req.user.id) {
        await client.query("ROLLBACK");

        return res.status(400).json({
          success: false,
          message: "You cannot deactivate your own account",
        });
      }

      // Already inactive
      if (!targetUser.is_active) {
        await client.query("ROLLBACK");

        return res.status(400).json({
          success: false,
          message: "User is already deactivated",
        });
      }

      // Prevent deactivating last active admin
      if (targetUser.role === "admin") {
        const adminCount = await client.query(
          `
          SELECT COUNT(*)::int AS count
          FROM users
          WHERE role = 'admin'
          AND is_active = true
          `,
        );

        if (adminCount.rows[0].count <= 1) {
          await client.query("ROLLBACK");

          return res.status(400).json({
            success: false,
            message: "Cannot deactivate the last active admin",
          });
        }
      }

      const result = await client.query(
        `
        UPDATE users
        SET
          is_active = false,
          updated_at = NOW()
        WHERE id = $1
        RETURNING
          id,
          full_name,
          email,
          role,
          is_active
        `,
        [id],
      );

      // Future audit log
      /*
      await client.query(
        `
        INSERT INTO audit_logs
        (
          user_id,
          action,
          entity,
          entity_id
        )
        VALUES ($1,$2,$3,$4)
        `,
        [
          req.user.id,
          'deactivate_user',
          'user',
          id
        ]
      );
      */

      await client.query("COMMIT");

      res.json({
        success: true,
        message: "User deactivated successfully",
        user: result.rows[0],
      });
    } catch (err) {
      await client.query("ROLLBACK");

      console.error(err);

      res.status(500).json({
        success: false,
        message: "Failed to deactivate user",
      });
    } finally {
      client.release();
    }
  },
);

router.patch(
  "/:id/activate",
  authMiddleware,
  authorizeRoles("admin"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { id } = req.params;

      await client.query("BEGIN");

      const userResult = await client.query(
        `
        SELECT *
        FROM users
        WHERE id = $1
        FOR UPDATE
        `,
        [id],
      );

      if (!userResult.rows.length) {
        await client.query("ROLLBACK");

        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      const targetUser = userResult.rows[0];

      if (targetUser.is_active) {
        await client.query("ROLLBACK");

        return res.status(400).json({
          success: false,
          message: "User is already active",
        });
      }

      const result = await client.query(
        `
        UPDATE users
        SET
          is_active = true,
          updated_at = NOW()
        WHERE id = $1
        RETURNING
          id,
          full_name,
          email,
          role,
          is_active
        `,
        [id],
      );

      await client.query("COMMIT");

      res.json({
        success: true,
        message: "User activated successfully",
        user: result.rows[0],
      });
    } catch (err) {
      await client.query("ROLLBACK");

      console.error(err);

      res.status(500).json({
        success: false,
        message: "Failed to activate user",
      });
    } finally {
      client.release();
    }
  },
);
export default router;
