import { authMiddleware, authorizeRoles } from "../middleware/auth.js";
import express from "express";
import Joi from "joi";
import { pool } from "../config/db.js";
import { blockDemoUser } from "../middleware/demo.js";

const router = express.Router();

// ===============================
// VALIDATION
// ===============================

const customerSchema = Joi.object({
  // BASIC

  name: Joi.string().min(2).max(100).required(),

  phone: Joi.string().min(10).max(15).required(),

  email: Joi.string().email().allow("", null),

  // ADDRESS

  address_line_1: Joi.string().allow("", null),

  address_line_2: Joi.string().allow("", null),

  city: Joi.string().allow("", null),

  state: Joi.string().allow("", null),

  country: Joi.string().allow("", null),

  postal_code: Joi.string().allow("", null),

  // BUSINESS

  gst_number: Joi.string().allow("", null),

  customer_type: Joi.string()
    .valid("retailer", "wholesaler", "distributor")
    .default("retailer"),

  credit_limit: Joi.number().min(0).default(0),

  notes: Joi.string().allow("", null),
});

// ===============================
// LOWERCASE HELPER
// ===============================
const toLowerCaseFields = (data) => ({
  ...data,

  // BASIC

  name: data.name ? data.name.toLowerCase() : "",

  // KEEP PHONE ORIGINAL
  phone: data.phone || "",

  // KEEP EMAIL ORIGINAL
  email: data.email || "",

  // ADDRESS

  address_line_1: data.address_line_1 ? data.address_line_1.toLowerCase() : "",

  address_line_2: data.address_line_2 ? data.address_line_2.toLowerCase() : "",

  city: data.city ? data.city.toLowerCase() : "",

  state: data.state ? data.state.toLowerCase() : "",

  country: data.country ? data.country.toLowerCase() : "",

  postal_code: data.postal_code || "",

  // BUSINESS

  gst_number: data.gst_number || "",

  customer_type: data.customer_type
    ? data.customer_type.toLowerCase()
    : "retailer",

  // KEEP NUMBER SAFE
  credit_limit: Number(data.credit_limit) || 0,

  notes: data.notes ? data.notes.toLowerCase() : "",
});

// ===============================
// CREATE CUSTOMER
// ===============================

router.post(
  "/",
  authMiddleware,
  authorizeRoles("admin", "manager", "staff"),
  blockDemoUser,
  async (req, res) => {
    const { error, value } = customerSchema.validate(req.body);

    if (error) {
      return res.status(400).json({
        success: false,
        error: error.details[0].message,
      });
    }

    try {
      const formattedData = toLowerCaseFields(value);

      const result = await pool.query(
        `
      INSERT INTO customers (
        name,
        phone,
        email,

        address_line_1,
        address_line_2,
        city,
        state,
        country,
        postal_code,

        gst_number,
        customer_type,
        credit_limit,
        notes
      )
      VALUES (
        $1,$2,$3,
        $4,$5,$6,$7,$8,$9,
        $10,$11,$12,$13
      )
      RETURNING *
      `,
        [
          formattedData.name,
          formattedData.phone,
          formattedData.email,

          formattedData.address_line_1,
          formattedData.address_line_2,
          formattedData.city,
          formattedData.state,
          formattedData.country,
          formattedData.postal_code,

          formattedData.gst_number,
          formattedData.customer_type,
          formattedData.credit_limit,
          formattedData.notes,
        ],
      );

      res.status(201).json({
        success: true,
        message: "Customer created successfully ✅",
        data: result.rows[0],
      });
    } catch (err) {
      // DUPLICATE PHONE

      if (err.code === "23505") {
        return res.status(400).json({
          success: false,
          error: "Phone number already exists",
        });
      }

      res.status(500).json({
        success: false,
        error: err.message,
      });
    }
  },
);

// ===============================
// GET ALL CUSTOMERS
// ===============================

router.get("/", authMiddleware, async (req, res) => {
  try {
    const { page = 1, limit = 10 } = req.query;

    const pageNum = Number(page);
    const limitNum = Number(limit);

    const offset = (pageNum - 1) * limitNum;

    const [customersResult, countResult] = await Promise.all([
      pool.query(
        `
        SELECT
          id,
          customer_code,
          name,
          phone,
          email,

          address_line_1,
          address_line_2,
          city,
          state,
          country,
          postal_code,

          gst_number,

          customer_type,
          current_balance,
          credit_limit,

          is_active,
          created_at

        FROM customers

        WHERE is_active = true

        ORDER BY created_at DESC

        LIMIT $1
        OFFSET $2
        `,
        [limitNum, offset],
      ),

      pool.query(`
        SELECT COUNT(*) AS total
        FROM customers
        WHERE is_active = true
      `),
    ]);

    const total = Number(countResult.rows[0].total);

    res.json({
      success: true,
      customers: customersResult.rows,

      page: pageNum,
      limit: limitNum,

      total,
      totalPages: Math.ceil(total / limitNum),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

// ===============================
// SEARCH CUSTOMERS
// ===============================

router.get("/search", authMiddleware, async (req, res) => {
  try {
    const { q = "", page = 1, limit = 10 } = req.query;

    const pageNum = Number(page);
    const limitNum = Number(limit);

    const offset = (pageNum - 1) * limitNum;

    const searchTerm = `%${q}%`;

    const [customersResult, countResult] = await Promise.all([
      pool.query(
        `
        SELECT
          id,
          customer_code,
          name,
          phone,
          city,
          state,
          country,
          customer_type

        FROM customers

        WHERE is_active = true

        AND (
          LOWER(name) LIKE LOWER($1)
          OR LOWER(phone) LIKE LOWER($1)
          OR LOWER(customer_code) LIKE LOWER($1)
          OR LOWER(city) LIKE LOWER($1)
          OR LOWER(state) LIKE LOWER($1)
          OR LOWER(country) LIKE LOWER($1)
        )

        ORDER BY name ASC

        LIMIT $2
        OFFSET $3
        `,
        [searchTerm, limitNum, offset],
      ),

      pool.query(
        `
        SELECT COUNT(*) AS total

        FROM customers

        WHERE is_active = true

        AND (
          LOWER(name) LIKE LOWER($1)
          OR LOWER(phone) LIKE LOWER($1)
          OR LOWER(customer_code) LIKE LOWER($1)
          OR LOWER(city) LIKE LOWER($1)
          OR LOWER(state) LIKE LOWER($1)
          OR LOWER(country) LIKE LOWER($1)
        )
        `,
        [searchTerm],
      ),
    ]);

    const total = Number(countResult.rows[0].total);

    res.json({
      success: true,
      customers: customersResult.rows,

      page: pageNum,
      limit: limitNum,

      total,
      totalPages: Math.ceil(total / limitNum),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

// ===============================
// GET SINGLE CUSTOMER
// ===============================

router.get("/:id", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `
      SELECT *
      FROM customers
      WHERE id = $1
      `,
      [req.params.id],
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: "Customer not found",
      });
    }

    res.json({
      success: true,
      data: result.rows[0],
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

// ===============================
// UPDATE CUSTOMER
// ===============================

router.put(
  "/:id",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  blockDemoUser,
  async (req, res) => {
    const { error, value } = customerSchema.validate(req.body);

    if (error) {
      return res.status(400).json({
        success: false,
        error: error.details[0].message,
      });
    }

    try {
      const formattedData = toLowerCaseFields(value);

      const result = await pool.query(
        `
      UPDATE customers
      SET
        name = $1,
        phone = $2,
        email = $3,

        address_line_1 = $4,
        address_line_2 = $5,
        city = $6,
        state = $7,
        country = $8,
        postal_code = $9,

        gst_number = $10,
        customer_type = $11,
        credit_limit = $12,
        notes = $13,

        updated_at = NOW()

      WHERE id = $14

      RETURNING *
      `,
        [
          formattedData.name,
          formattedData.phone,
          formattedData.email,

          formattedData.address_line_1,
          formattedData.address_line_2,
          formattedData.city,
          formattedData.state,
          formattedData.country,
          formattedData.postal_code,

          formattedData.gst_number,
          formattedData.customer_type,
          formattedData.credit_limit,
          formattedData.notes,

          req.params.id,
        ],
      );

      if (!result.rows.length) {
        return res.status(404).json({
          success: false,
          error: "Customer not found",
        });
      }

      res.json({
        success: true,
        message: "Customer updated successfully ✅",
        data: result.rows[0],
      });
    } catch (err) {
      if (err.code === "23505") {
        return res.status(400).json({
          success: false,
          error: "Phone number already exists",
        });
      }

      res.status(500).json({
        success: false,
        error: err.message,
      });
    }
  },
);

// ===============================
// DELETE CUSTOMER
// ===============================

router.delete(
  "/:id",
  authMiddleware,
  authorizeRoles("admin"),
  blockDemoUser,
  async (req, res) => {
    try {
      const result = await pool.query(
        `
      UPDATE customers
      SET
        is_active = false,
        updated_at = NOW()

      WHERE id = $1

      RETURNING id
      `,
        [req.params.id],
      );

      if (!result.rows.length) {
        return res.status(404).json({
          success: false,
          error: "Customer not found",
        });
      }

      res.json({
        success: true,
        message: "Customer deleted successfully ✅",
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err.message,
      });
    }
  },
);

export default router;
