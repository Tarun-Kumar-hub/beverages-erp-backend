import { authMiddleware, authorizeRoles } from "../middleware/auth.js";

import { blockDemoUser } from "../middleware/demo.js";

import express from "express";
import { pool } from "../config/db.js";
import Joi from "joi";

const router = express.Router();

const BASE_SIZE = 55;

// ===============================
// VALIDATION
// ===============================
const containerSchema = Joi.object({
  recipe_id: Joi.string().uuid().required(),
  size: Joi.number().positive().required(),
});

// ===============================
// PREVIEW API (NO CHANGE)
// ===============================
router.get(
  "/preview/:recipe_id/:size",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  async (req, res) => {
    try {
      const { recipe_id, size } = req.params;

      const result = await pool.query(
        `SELECT m.id, m.name, m.unit, ri.quantity, m.quantity AS stock
       FROM recipe_items ri
       JOIN materials m ON m.id = ri.material_id
       WHERE ri.recipe_id = $1`,
        [recipe_id],
      );

      const preview = result.rows.map((item) => ({
        material_id: item.id,
        name: item.name,
        unit: item.unit,
        stock: Number(item.stock),
        required: (size / BASE_SIZE) * item.quantity,
      }));

      res.json(preview);
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: "Preview error" });
    }
  },
);

// ===============================
// CREATE CONTAINER (UPGRADED)
// ===============================
router.post(
  "/",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { error, value } = containerSchema.validate(req.body);
      if (error) {
        return res.status(400).json({ message: error.details[0].message });
      }

      const { recipe_id, size } = value;

      await client.query("BEGIN");

      // 🔒 Lock materials
      const { rows } = await client.query(
        `SELECT ri.material_id, ri.quantity,
              m.name, m.quantity AS stock, m.unit
       FROM recipe_items ri
       JOIN materials m ON m.id = ri.material_id
       WHERE ri.recipe_id = $1
       FOR UPDATE`,
        [recipe_id],
      );

      if (!rows.length) {
        throw new Error("Recipe not found");
      }

      // 🧮 Calculate required
      const calculated = rows.map((item) => {
        const required = Number(
          ((size / BASE_SIZE) * item.quantity).toFixed(4),
        );

        if (item.stock < required) {
          throw new Error(
            `${item.name} low stock (Need ${required}${item.unit}, Have ${item.stock})`,
          );
        }

        return {
          material_id: item.material_id,
          required,
        };
      });

      // 📉 Deduct + log inventory
      for (const item of calculated) {
        await client.query(
          `UPDATE materials
         SET quantity = quantity - $1,
             updated_at = NOW()
         WHERE id = $2`,
          [item.required, item.material_id],
        );

        // ✅ Inventory tracking
        await client.query(
          `INSERT INTO inventory_transactions 
         (material_id, change, type)
         VALUES ($1, $2, 'production')`,
          [item.material_id, -item.required],
        );
      }

      // 📦 Create container (NEW fields auto handled)
      const containerResult = await client.query(
        `INSERT INTO containers (recipe_id, size)
       VALUES ($1, $2)
       RETURNING *`,
        [recipe_id, size],
      );

      await client.query("COMMIT");

      res.json({
        message: `✅ ${containerResult.rows[0].container_code} Created`,
        data: containerResult.rows[0],
      });
    } catch (err) {
      await client.query("ROLLBACK");

      console.error(err);
      res.status(400).json({ message: err.message });
    } finally {
      client.release();
    }
  },
);

// ===============================
// GET ALL CONTAINERS
// ===============================
router.get("/", authMiddleware, async (req, res) => {
  try {
    const { page = 1, limit = 10, search = "", status = "" } = req.query;

    const pageNum = Number(page);
    const limitNum = Number(limit);
    const offset = (pageNum - 1) * limitNum;

    const conditions = [];
    const values = [];

    // Search container code
    if (search) {
      values.push(`%${search}%`);

      conditions.push(`c.container_code ILIKE $${values.length}`);
    }

    // Status filter
    if (status) {
      values.push(status);

      conditions.push(`c.status = $${values.length}`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const [containersResult, countResult] = await Promise.all([
      pool.query(
        `
          SELECT
            c.*,
            r.flavour,
            (c.size * 1000 - c.used_volume) AS remaining_ml

          FROM containers c

          JOIN recipes r
          ON r.id = c.recipe_id

          ${whereClause}

          ORDER BY c.container_no DESC

          LIMIT $${values.length + 1}
          OFFSET $${values.length + 2}
          `,
        [...values, limitNum, offset],
      ),

      pool.query(
        `
          SELECT COUNT(*) AS total

          FROM containers c

          JOIN recipes r
          ON r.id = c.recipe_id

          ${whereClause}
          `,
        values,
      ),
    ]);

    const total = Number(countResult.rows[0].total);

    res.json({
      containers: containersResult.rows,
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.ceil(total / limitNum),
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      message: "Error fetching containers",
    });
  }
});
// ===============================
// DELETE CONTAINER (UPGRADED)
// ===============================
router.delete(
  "/:id",
  authMiddleware,
  authorizeRoles("admin"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { id } = req.params;

      await client.query("BEGIN");

      // 🔍 1. Check container exists
      const container = await client.query(
        `SELECT * FROM containers WHERE id = $1`,
        [id],
      );

      if (!container.rows.length) {
        throw new Error("Container not found");
      }

      // 🔥 2. CHECK IF USED IN PACKING (IMPORTANT)
      const usage = await client.query(
        `SELECT 1 FROM product_transactions 
       WHERE container_id = $1 LIMIT 1`,
        [id],
      );

      if (usage.rows.length > 0) {
        throw new Error(
          "❌ Cannot delete container. It has been used in packing.",
        );
      }

      const { recipe_id, size } = container.rows[0];

      // 🔒 3. Lock materials
      const { rows } = await client.query(
        `SELECT ri.material_id, ri.quantity
       FROM recipe_items ri
       WHERE ri.recipe_id = $1
       FOR UPDATE`,
        [recipe_id],
      );

      // ♻️ 4. Restore stock
      for (const item of rows) {
        const restoreQty = Number(
          ((size / BASE_SIZE) * item.quantity).toFixed(4),
        );

        await client.query(
          `UPDATE materials
         SET quantity = quantity + $1,
             updated_at = NOW()
         WHERE id = $2`,
          [restoreQty, item.material_id],
        );

        await client.query(
          `INSERT INTO inventory_transactions 
         (material_id, change, type)
         VALUES ($1, $2, 'restore')`,
          [item.material_id, restoreQty],
        );
      }

      // 🗑️ 5. Delete container
      await client.query(`DELETE FROM containers WHERE id = $1`, [id]);

      await client.query("COMMIT");

      res.json({
        message: "♻️ Container deleted & stock restored",
      });
    } catch (err) {
      await client.query("ROLLBACK");

      console.error(err);
      res.status(400).json({ message: err.message });
    } finally {
      client.release();
    }
  },
);

router.patch(
  "/:id/mark-used",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  blockDemoUser,
  async (req, res) => {
    try {
      const { id } = req.params;

      const result = await pool.query(
        `UPDATE containers
       SET status = 'used',
           updated_at = NOW()
       WHERE id = $1 AND status = 'active'
       RETURNING *`,
        [id],
      );

      if (!result.rowCount) {
        return res.status(400).json({
          message: "Already used or not found",
        });
      }

      res.json({ message: "Marked as used ✅" });
    } catch {
      res.status(500).json({ message: "Error updating container" });
    }
  },
);
export default router;
