// 🔑 Key Idea:
// FINAL ERP-level Materials API
// - meaningful inventory types
// - full audit tracking
// - safe transactions + locking
import { authMiddleware, authorizeRoles } from "../middleware/auth.js";
import express from "express";
import { pool } from "../config/db.js";
import Joi from "joi";
import { blockDemoUser } from "../middleware/demo.js";

const router = express.Router();

// ===============================
// VALIDATION
// ===============================
const materialSchema = Joi.object({
  name: Joi.string().trim().min(2).required(),
  type: Joi.string().valid("premix", "chemical", "packaging").required(),
  quantity: Joi.number().min(0).required(),
  unit: Joi.string().valid("g", "kg", "ml", "l", "pcs").required(),
  min_threshold: Joi.number().min(0).optional(),
});

// ===============================
// ➕ CREATE MATERIAL
// ===============================
router.post(
  "/",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { error, value } = materialSchema.validate(req.body);
      if (error) throw new Error(error.details[0].message);

      const { name, type, quantity, unit, min_threshold = 0 } = value;

      await client.query("BEGIN");

      const result = await client.query(
        `INSERT INTO materials (name, type, quantity, unit, min_threshold)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING *`, //return full row
        [name, type, quantity, unit, min_threshold],
      );

      const material = result.rows[0];

      // 🔥 FIXED TYPE
      if (quantity > 0) {
        await client.query(
          `INSERT INTO inventory_transactions 
         (material_id, change, type, note)
         VALUES ($1, $2, 'initial', 'Initial stock')`,
          [material.id, quantity],
        );
      }

      await client.query("COMMIT");
      res.json(material);
    } catch (err) {
      await client.query("ROLLBACK");

      if (err.code === "23505") {
        return res.status(400).json({ message: "Material already exists" });
      }

      res.status(400).json({ message: err.message });
    } finally {
      client.release();
    }
  },
);

// ===============================
// 📦 GET MATERIALS
// ===============================
router.get("/", authMiddleware, async (req, res) => {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 5;
    const search = req.query.search || "";

    const offset = (page - 1) * limit;

    const conditions = [];
    const values = [];

    // SEARCH BY MATERIAL NAME
    if (search) {
      values.push(`%${search}%`);
      conditions.push(`name ILIKE $${values.length}`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const [materials, totalCount] = await Promise.all([
      pool.query(
        `
        SELECT *,
        (quantity <= min_threshold) AS is_low_stock
        FROM materials
        ${whereClause}
        ORDER BY updated_at DESC
        LIMIT $${values.length + 1}
        OFFSET $${values.length + 2}
        `,
        [...values, limit, offset],
      ),

      pool.query(
        `
        SELECT COUNT(*) 
        FROM materials
        ${whereClause}
        `,
        values,
      ),
    ]);

    const total = Number(totalCount.rows[0].count);

    res.json({
      materials: materials.rows,
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      message: "Fetch error",
    });
  }
});

// ===============================
// ✏️ UPDATE MATERIAL
// ===============================
router.put(
  "/:id",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { id } = req.params;

      const { error, value } = materialSchema.validate(req.body);
      if (error) throw new Error(error.details[0].message);

      const { name, type, quantity, unit, min_threshold = 0 } = value;

      await client.query("BEGIN");

      const old = await client.query(
        `SELECT quantity FROM materials WHERE id = $1 FOR UPDATE`,
        [id],
      );

      if (!old.rows.length) throw new Error("Material not found");

      const diff = Number(quantity) - Number(old.rows[0].quantity);

      const result = await client.query(
        `UPDATE materials
       SET name=$1,
           type=$2,
           quantity=$3,
           unit=$4,
           min_threshold=$5,
           updated_at=NOW()
       WHERE id=$6
       RETURNING *`,
        [name, type, quantity, unit, min_threshold, id],
      );

      if (diff !== 0) {
        await client.query(
          `INSERT INTO inventory_transactions 
         (material_id, change, type, note)
         VALUES ($1, $2, 'adjustment', 'Manual update')`,
          [id, diff],
        );
      }

      await client.query("COMMIT");
      res.json(result.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK");
      res.status(400).json({ message: err.message });
    } finally {
      client.release();
    }
  },
);

// ===============================
// ❌ DELETE MATERIAL (IMPROVED)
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

      // 🔒 Lock material
      const materialRes = await client.query(
        `SELECT * FROM materials WHERE id=$1 FOR UPDATE`,
        [id],
      );

      if (!materialRes.rows.length) {
        throw new Error("Material not found");
      }

      const material = materialRes.rows[0];

      // 🔥 STEP 0: Check dependency (IMPORTANT)
      const recipeCheck = await client.query(
        `SELECT r.flavour
       FROM recipe_items ri
       JOIN recipes r ON r.id = ri.recipe_id
       WHERE ri.material_id = $1`,
        [id],
      );

      if (recipeCheck.rows.length > 0) {
        const recipes = recipeCheck.rows.map((r) => r.flavour).join(", ");

        throw new Error(`Material used in recipes: ${recipes}`);
      }

      // 🔥 STEP 1: Rename (avoid unique conflict)
      const newName = `${material.name}_deleted_${Date.now()}`;

      await client.query(
        `UPDATE materials
       SET name = $1,
           updated_at = NOW()
       WHERE id = $2`,
        [newName, id],
      );

      // 🔥 STEP 2: Log removal
      if (material.quantity > 0) {
        await client.query(
          `INSERT INTO inventory_transactions 
         (material_id, change, type, note)
         VALUES ($1, $2, 'adjustment', 'Material deleted')`,
          [id, -material.quantity],
        );
      }

      // 🔥 STEP 3: Delete
      await client.query(`DELETE FROM materials WHERE id=$1`, [id]);

      await client.query("COMMIT");

      res.json({ message: "Material deleted safely ✅" });
    } catch (err) {
      await client.query("ROLLBACK");

      console.error(err);

      res.status(400).json({
        message: err.message,
      });
    } finally {
      client.release();
    }
  },
);
// ===============================
// ➕ ADD STOCK
// ===============================
router.put(
  "/add-stock/:id",
  authMiddleware,
  blockDemoUser,
  authorizeRoles("admin", "manager"),
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { id } = req.params;

      const { quantity } = req.body;

      if (!quantity || quantity <= 0) {
        throw new Error("Invalid quantity");
      }

      await client.query("BEGIN");

      const updated = await client.query(
        `UPDATE materials
       SET quantity = quantity + $1,
           updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
        [quantity, id],
      );

      if (!updated.rows.length) throw new Error("Material not found");

      // 🔥 FIXED TYPE
      await client.query(
        `INSERT INTO inventory_transactions 
       (material_id, change, type, note)
       VALUES ($1, $2, 'stock_add', 'Stock added')`,
        [id, quantity],
      );

      await client.query("COMMIT");

      res.json(updated.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK");
      res.status(400).json({ message: err.message });
    } finally {
      client.release();
    }
  },
);

// ===============================
// 📊 INVENTORY HISTORY
// ===============================
router.get("/inventory-history", authMiddleware, async (req, res) => {
  try {
    const {
      search = "",
      type = "",
      start_date = "",
      end_date = "",
      page = 1,
      limit = 10,
    } = req.query;

    const pageNum = Number(page);
    const limitNum = Number(limit);

    const offset = (pageNum - 1) * limitNum;

    // ======================================
    // DYNAMIC FILTERS
    // ======================================

    const conditions = [];
    const values = [];

    // SEARCH MATERIAL NAME
    if (search) {
      values.push(`%${search}%`);

      conditions.push(`m.name ILIKE $${values.length}`);
    }

    // TYPE FILTER
    if (type) {
      values.push(type);

      conditions.push(`it.type = $${values.length}`);
    }

    // START DATE
    if (start_date) {
      const startUtc = new Date(`${start_date}T00:00:00+05:30`).toISOString();

      values.push(startUtc);

      conditions.push(`it.created_at >= $${values.length}`);
    }

    // END DATE
    if (end_date) {
      const endUtc = new Date(`${end_date}T23:59:59.999+05:30`).toISOString();

      values.push(endUtc);

      conditions.push(`it.created_at <= $${values.length}`);
    }

    // ======================================
    // WHERE CLAUSE
    // ======================================

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    // ======================================
    // DATA + TOTAL COUNT
    // ======================================

    const [historyResult, totalResult] = await Promise.all([
      pool.query(
        `
          SELECT
            it.id,
            m.name AS material_name,
            it.change,
            it.type,
            it.note,
            it.created_at

          FROM inventory_transactions it

          JOIN materials m
          ON m.id = it.material_id

          ${whereClause}

          ORDER BY it.created_at DESC

          LIMIT $${values.length + 1}
          OFFSET $${values.length + 2}
          `,
        [...values, limitNum, offset],
      ),

      pool.query(
        `
          SELECT COUNT(*) AS total

          FROM inventory_transactions it

          JOIN materials m
          ON m.id = it.material_id

          ${whereClause}
          `,
        values,
      ),
    ]);

    const total = Number(totalResult.rows[0].total);

    // ======================================
    // RESPONSE
    // ======================================
    console.log(historyResult.rows);
    res.json({
      history: historyResult.rows,
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.ceil(total / limitNum),
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      message: "History error",
    });
  }
});

export default router;
