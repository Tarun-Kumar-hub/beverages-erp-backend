import { authMiddleware, authorizeRoles } from "../middleware/auth.js";
import { blockDemoUser } from "../middleware/demo.js";

import express from "express";
import { pool } from "../config/db.js";

const router = express.Router();

//
// ===============================
// 1️⃣ GET PRODUCTS (SEARCH + FILTER)
// ===============================
router.get("/", authMiddleware, async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      search = "",
      filter,
      status = "active",
    } = req.query;

    const pageNum = Number(page);
    const limitNum = Number(limit);
    const offset = (pageNum - 1) * limitNum;

    let whereClause = `
      FROM products p
      JOIN recipes r ON p.recipe_id = r.id
      WHERE 1=1
    `;

    const values = [];
    let i = 1;

    // ===============================
    // STATUS FILTER
    // ===============================
    if (status === "active") {
      whereClause += ` AND p.is_active = true`;
    } else if (status === "inactive") {
      whereClause += ` AND p.is_active = false`;
    }

    // ===============================
    // SEARCH
    // ===============================
    if (search) {
      whereClause += `
        AND (
          r.flavour ILIKE $${i}
          OR COALESCE(p.sku, '') ILIKE $${i}
        )
      `;

      values.push(`%${search}%`);
      i++;
    }

    // ===============================
    // STOCK FILTERS
    // ===============================
    if (filter === "low") {
      whereClause += `
        AND p.quantity < COALESCE(p.low_stock_threshold, 0)
      `;
    }

    if (filter === "out") {
      whereClause += `
        AND p.quantity = 0
      `;
    }

    const productsQuery = `
      SELECT
        p.id,
        r.flavour,
        p.pouch_volume,
        p.quantity,
        p.unit,
        p.price,
        p.low_stock_threshold,
        p.is_active,

        ROUND(
          (p.pouch_volume * p.quantity) / 1000.0,
          2
        ) AS total_liters,

        (p.quantity = 0) AS is_out_of_stock,

        (
          p.quantity <
          COALESCE(p.low_stock_threshold, 0)
        ) AS is_low_stock

      ${whereClause}

      ORDER BY r.flavour, p.pouch_volume

      LIMIT $${i}
      OFFSET $${i + 1}
    `;

    const countQuery = `
      SELECT COUNT(*) AS total
      ${whereClause}
    `;

    const [productsResult, countResult] = await Promise.all([
      pool.query(productsQuery, [...values, limitNum, offset]),

      pool.query(countQuery, values),
    ]);

    const total = Number(countResult.rows[0].total);

    res.json({
      products: productsResult.rows,
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.ceil(total / limitNum),
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: "Failed to fetch products",
    });
  }
});
//
// ===============================
// 2️⃣ SUMMARY
// ===============================
router.get("/summary", authMiddleware, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT 
        COUNT(*) AS total_products,
        COALESCE(SUM(quantity),0) AS total_items,

        SUM(CASE WHEN quantity = 0 THEN 1 ELSE 0 END) AS out_of_stock,

        SUM(CASE 
          WHEN quantity < COALESCE(low_stock_threshold, 0) THEN 1 
          ELSE 0 
        END) AS low_stock

      FROM products
      WHERE is_active = true
    `);

    const data = rows[0];

    res.json({
      total_products: Number(data.total_products),
      total_items: Number(data.total_items),
      out_of_stock: Number(data.out_of_stock),
      low_stock: Number(data.low_stock),
    });
  } catch (err) {
    res.status(500).json({ error: "Summary failed" });
  }
});

//
// ===============================
// 3️⃣ PRODUCT HISTORY (WITH TRACE 🔥)
// ===============================
router.get("/:id/history", authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;

    const { page = 1, limit = 10 } = req.query;

    const pageNum = Number(page);
    const limitNum = Number(limit);

    const offset = (pageNum - 1) * limitNum;

    const [historyResult, countResult] = await Promise.all([
      pool.query(
        `
        SELECT
          pt.id,
          pt.change,
          pt.type,
          pt.note,
          pt.created_at,
          c.container_code

        FROM product_transactions pt

        LEFT JOIN containers c
        ON pt.container_id = c.id

        WHERE pt.product_id = $1

        ORDER BY pt.created_at DESC

        LIMIT $2
        OFFSET $3
        `,
        [id, limitNum, offset],
      ),

      pool.query(
        `
        SELECT COUNT(*) AS total

        FROM product_transactions

        WHERE product_id = $1
        `,
        [id],
      ),
    ]);

    const total = Number(countResult.rows[0].total);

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
      error: "Failed to fetch history",
    });
  }
});
//
// ===============================
// 4️⃣ ADJUST STOCK (SAFE)
// ===============================
router.patch(
  "/:id/adjust",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { id } = req.params;
      const { change, type = "adjustment" } = req.body;

      const allowedTypes = ["adjustment", "damage"];

      if (!allowedTypes.includes(type)) {
        throw new Error("Invalid type");
      }

      if (!Number.isFinite(change)) {
        throw new Error("Invalid change value");
      }

      if (change === 0) {
        throw new Error("Change cannot be zero");
      }

      if (Math.abs(change) > 100000) {
        throw new Error("Change too large");
      }

      await client.query("BEGIN");

      const { rows } = await client.query(
        `SELECT quantity FROM products WHERE id=$1 FOR UPDATE`,
        [id],
      );

      if (!rows.length) throw new Error("Product not found");

      const newQty = rows[0].quantity + change;

      if (newQty < 0) {
        throw new Error("Stock cannot be negative");
      }

      await client.query(
        `UPDATE products
       SET quantity = $1,
           updated_at = NOW()
       WHERE id = $2`,
        [newQty, id],
      );

      await client.query(
        `INSERT INTO product_transactions
       (product_id, change, type, note)
       VALUES ($1, $2, $3, $4)`,
        [id, change, type, "Manual update"],
      );

      await client.query("COMMIT");

      res.json({
        message: "Stock updated ✅",
        quantity: newQty,
      });
    } catch (err) {
      await client.query("ROLLBACK");
      res.status(400).json({ error: err.message });
    } finally {
      client.release();
    }
  },
);

//
// ===============================
// 5️⃣ TOGGLE PRODUCT
// ===============================
router.patch(
  "/:id/toggle",
  authMiddleware,
  authorizeRoles("admin"),
  blockDemoUser,
  async (req, res) => {
    try {
      const { id } = req.params;

      await pool.query(
        `UPDATE products
       SET is_active = NOT is_active,
           updated_at = NOW()
       WHERE id = $1`,
        [id],
      );

      res.json({ message: "Product status updated" });
    } catch {
      res.status(500).json({ error: "Failed" });
    }
  },
);

//
// ===============================
// 6️⃣ GET SINGLE PRODUCT
// ===============================
router.get("/:id", authMiddleware, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT 
        p.*,
        r.flavour
       FROM products p
       JOIN recipes r ON p.recipe_id = r.id
       WHERE p.id = $1`,
      [req.params.id],
    );

    if (!rows.length) {
      return res.status(404).json({ error: "Not found" });
    }

    res.json(rows[0]);
  } catch {
    res.status(500).json({ error: "Failed" });
  }
});

export default router;
