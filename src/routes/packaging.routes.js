import { authMiddleware, authorizeRoles } from "../middleware/auth.js";
import express from "express";
import Joi from "joi";
import { pool } from "../config/db.js";
import { blockDemoUser } from "../middleware/demo.js";

const router = express.Router();

// ===============================
// VALIDATION
// ===============================
const packSchema = Joi.object({
  container_id: Joi.string().uuid().required(),

  pouch_volume: Joi.number().positive().required(),
  pouch_count: Joi.number().integer().positive().required(),

  pouch_material_id: Joi.string().uuid().required(),
  pouch_qty_per_unit: Joi.number().positive().required(),

  bundle_material_id: Joi.string().uuid().required(),
  bundle_material_used: Joi.number().positive().required(),
  bundles_created: Joi.number().integer().positive().required(),
});

// ===============================
// GET ACTIVE CONTAINERS
// ===============================
router.get("/containers", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        c.id,
        c.container_code,
        c.size,
        c.used_volume,
        r.flavour
      FROM containers c
      JOIN recipes r ON c.recipe_id = r.id
      WHERE c.status = 'active'
      ORDER BY c.created_at DESC
    `);

    res.json(result.rows);
  } catch {
    res.status(500).json({ error: "Failed to fetch containers" });
  }
});

// ===============================
// GET PACKAGING MATERIALS
// ===============================
router.get("/materials", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT id, name, quantity, unit
      FROM materials
      WHERE type = 'packaging'
      ORDER BY name
    `);

    res.json(result.rows);
  } catch {
    res.status(500).json({ error: "Failed to fetch materials" });
  }
});

// ===============================
// PACK CONTAINER
// ===============================
router.post(
  "/pack",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  blockDemoUser,
  async (req, res) => {
    const { error, value } = packSchema.validate(req.body);

    if (error) {
      return res.status(400).json({ error: error.details[0].message });
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const {
        container_id,
        pouch_volume,
        pouch_count,
        pouch_material_id,
        pouch_qty_per_unit,
        bundle_material_id,
        bundle_material_used,
        bundles_created,
      } = value;

      // Safety limit
      if (pouch_count > 100000) {
        throw new Error("Too many pouches");
      }

      // 🔒 LOCK CONTAINER
      const { rows } = await client.query(
        `SELECT c.id, c.size, c.used_volume, c.recipe_id
       FROM containers c
       WHERE c.id = $1 AND c.status = 'active'
       FOR UPDATE`,
        [container_id],
      );

      if (!rows.length) throw new Error("Container not available");

      const container = rows[0];

      // ❗ VALIDATIONS
      if (pouch_material_id === bundle_material_id) {
        throw new Error("Materials cannot be same");
      }

      const { rowCount } = await client.query(
        `SELECT 1 FROM materials 
       WHERE id = ANY($1) AND type='packaging'`,
        [[pouch_material_id, bundle_material_id]],
      );

      if (rowCount < 2) {
        throw new Error("Invalid packaging materials");
      }

      // 🧮 CALCULATIONS
      const capacity = Math.round(container.size * 1000);
      const used_volume = Math.round(container.used_volume || 0);

      const total_volume = Math.round(pouch_volume * pouch_count);
      const total_pouch_material = Math.round(pouch_qty_per_unit * pouch_count);
      const total_bundle_material = Math.round(bundle_material_used);

      const remaining = capacity - used_volume;

      if (total_volume > remaining) {
        throw new Error("Exceeds remaining capacity");
      }

      // 📉 DEDUCT MATERIALS
      const [pouchRes, bundleRes] = await Promise.all([
        client.query(
          `UPDATE materials
         SET quantity = quantity - $1, updated_at = NOW()
         WHERE id = $2 AND quantity >= $1`,
          [total_pouch_material, pouch_material_id],
        ),
        client.query(
          `UPDATE materials
         SET quantity = quantity - $1, updated_at = NOW()
         WHERE id = $2 AND quantity >= $1`,
          [total_bundle_material, bundle_material_id],
        ),
      ]);

      if (!pouchRes.rowCount) throw new Error("Insufficient pouch material");
      if (!bundleRes.rowCount) throw new Error("Insufficient bundle material");

      // 🧾 INVENTORY LOGS
      await Promise.all([
        client.query(
          `INSERT INTO inventory_transactions (material_id, change, type)
         VALUES ($1, $2, 'packaging')`,
          [pouch_material_id, -total_pouch_material],
        ),
        client.query(
          `INSERT INTO inventory_transactions (material_id, change, type)
         VALUES ($1, $2, 'packaging')`,
          [bundle_material_id, -total_bundle_material],
        ),
      ]);

      // 📦 PRODUCT UPSERT
      await client.query(
        `INSERT INTO products (recipe_id, pouch_volume, quantity)
       VALUES ($1, $2, $3)
       ON CONFLICT (recipe_id, pouch_volume)
       DO UPDATE SET 
         quantity = products.quantity + EXCLUDED.quantity,
         updated_at = NOW()`,
        [container.recipe_id, pouch_volume, pouch_count],
      );

      // 🔍 GET PRODUCT ID
      const { rows: productRows } = await client.query(
        `SELECT id FROM products 
       WHERE recipe_id = $1 AND pouch_volume = $2`,
        [container.recipe_id, pouch_volume],
      );

      const product_id = productRows[0].id;

      // 🧾 PRODUCT TRANSACTION
      await client.query(
        `INSERT INTO product_transactions
       (product_id, change, type, container_id, note)
       VALUES ($1, $2, 'packaging', $3, $4)`,
        [
          product_id,
          pouch_count,
          container_id,
          `Packed ${pouch_count} units (${pouch_volume}ml)`,
        ],
      );

      // 🔄 UPDATE CONTAINER
      let new_used = used_volume + total_volume;
      if (new_used > capacity) new_used = capacity;

      const isFull = new_used >= capacity;

      await client.query(
        `UPDATE containers
       SET used_volume = $1,
           status = CASE WHEN $3 THEN 'used' ELSE 'active' END,
           updated_at = NOW()
       WHERE id = $2`,
        [new_used, container_id, isFull],
      );

      const remaining_after = capacity - new_used;

      // 🧾 PACKAGING LOG
      await client.query(
        `INSERT INTO packaging_logs (
        container_id, recipe_id,
        pouch_volume, pouch_count,
        pouch_material_id, pouch_quantity_per_unit,
        bundle_material_id, bundle_material_used,
        bundles_created, total_volume,
        remaining_container_volume
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          container_id,
          container.recipe_id,
          pouch_volume,
          pouch_count,
          pouch_material_id,
          pouch_qty_per_unit,
          bundle_material_id,
          total_bundle_material,
          bundles_created,
          total_volume,
          remaining_after,
        ],
      );

      await client.query("COMMIT");

      res.json({
        message: "Packaging done ✅",
        data: {
          packed_units: pouch_count,
          remaining_container_volume: remaining_after,
        },
      });
    } catch (err) {
      await client.query("ROLLBACK");
      res.status(400).json({ error: err.message });
    } finally {
      client.release();
    }
  },
);

// ===============================
// STOCK
// ===============================
router.get("/stock", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        r.flavour,
        p.pouch_volume,
        SUM(p.quantity)::int AS total
      FROM products p
      JOIN recipes r ON p.recipe_id = r.id
      GROUP BY r.flavour, p.pouch_volume
    `);

    res.json(result.rows);
  } catch {
    res.status(500).json({ error: "Stock error" });
  }
});

// ===============================
// LOGS
// ===============================
router.get(
  "/logs",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  async (req, res) => {
    try {
      const { page = 1, limit = 5 } = req.query;

      const pageNum = Number(page);
      const limitNum = Number(limit);
      const offset = (pageNum - 1) * limitNum;

      const [logsResult, countResult] = await Promise.all([
        pool.query(
          `
        SELECT pl.*, c.container_code
        FROM packaging_logs pl
        JOIN containers c ON pl.container_id = c.id
        ORDER BY pl.created_at DESC
        LIMIT $1
        OFFSET $2
        `,
          [limitNum, offset],
        ),

        pool.query(`
        SELECT COUNT(*) AS total
        FROM packaging_logs
      `),
      ]);

      const total = Number(countResult.rows[0].total);

      res.json({
        logs: logsResult.rows,
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      });
    } catch (err) {
      console.error(err);

      res.status(500).json({
        error: "Logs error",
      });
    }
  },
);

export default router;
