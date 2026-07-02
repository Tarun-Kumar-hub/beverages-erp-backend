import express from "express";
import { pool } from "../config/db.js";
import { authMiddleware, authorizeRoles } from "../middleware/auth.js";
import { blockDemoUser } from "../middleware/demo.js";

const router = express.Router();

//
// ======================================
// CREATE ORDER
// ======================================
//

router.post(
  "/",
  authMiddleware,
  authorizeRoles("admin", "manager", "staff"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const {
        customer_id,
        payment_status = "unpaid",
        order_status = "pending",
        payment_method = null,
        discount_percentage = 0,
        gst_percentage = 18,
        paid_amount = 0,
        notes = "",
        items = [],
      } = req.body;

      // ======================================
      // VALIDATION
      // ======================================

      if (!customer_id) {
        throw new Error("Customer is required");
      }

      if (!items.length) {
        throw new Error("Add at least one item");
      }

      await client.query("BEGIN");

      // ======================================
      // CUSTOMER
      // ======================================

      const customerResult = await client.query(
        `
      SELECT *
      FROM customers
      WHERE id = $1
      AND is_active = true
      `,
        [customer_id],
      );

      if (!customerResult.rows.length) {
        throw new Error("Customer not found");
      }

      const customer = customerResult.rows[0];

      // ======================================
      // CALCULATE TOTALS
      // ======================================

      let subtotal = 0;

      const processedItems = [];

      for (const item of items) {
        const {
          product_id,

          quantity: bundles,

          unit_price: custom_price,
        } = item;

        if (!product_id || !bundles) {
          throw new Error("Invalid item");
        }

        // ======================================
        // LOCK PRODUCT
        // ======================================

        const productResult = await client.query(
          `
          SELECT
            p.*,
            r.flavour
          FROM products p
          JOIN recipes r
            ON r.id = p.recipe_id
          WHERE p.id = $1
          FOR UPDATE
          `,
          [product_id],
        );

        if (!productResult.rows.length) {
          throw new Error("Product not found");
        }

        const product = productResult.rows[0];

        // ======================================
        // 1 bundle = 12 pieces
        // ======================================

        const piecesRequired = Number(bundles) * 13;

        // ======================================
        // STOCK CHECK
        // ======================================

        if (product.quantity < piecesRequired) {
          throw new Error(
            `${product.flavour} ${product.pouch_volume}ml only has ${Math.floor(
              product.quantity / 13,
            )} bundles stock`,
          );
        }

        // ======================================
        // PRICE
        // ======================================

        const unit_price = Number(custom_price || product.price);

        // bundle price × bundles

        const total_price = unit_price * Number(bundles);

        subtotal += total_price;

        processedItems.push({
          product_id: product.id,

          product_name: product.flavour,

          pouch_volume: product.pouch_volume,

          bundles: Number(bundles),

          quantity: piecesRequired,

          unit_price,

          total_price,
        });
      }

      // ======================================
      // DISCOUNT
      // ======================================

      const discount_amount =
        (subtotal * Number(discount_percentage || 0)) / 100;

      // ======================================
      // TAXABLE
      // ======================================

      const taxable_amount = subtotal - discount_amount;

      // ======================================
      // GST
      // ======================================

      const gst_amount = (taxable_amount * Number(gst_percentage || 0)) / 100;

      // ======================================
      // FINAL TOTAL
      // ======================================

      const total = taxable_amount + gst_amount;

      const final_paid_amount = Number(paid_amount || 0);

      if (final_paid_amount > total) {
        throw new Error("Paid amount cannot exceed total");
      }

      // ======================================
      // AUTO PAYMENT STATUS
      // ======================================

      let finalPaymentStatus = payment_status;

      if (final_paid_amount === 0) {
        finalPaymentStatus = "unpaid";
      } else if (final_paid_amount < total) {
        finalPaymentStatus = "partial";
      } else {
        finalPaymentStatus = "paid";
      }

      // ======================================
      // CREATE ORDER
      // ======================================

      const orderResult = await client.query(
        `
        INSERT INTO orders (
          customer_id,
          customer_name,
          customer_phone,

          payment_status,
          order_status,
          payment_method,

          subtotal,
          discount_percentage,
          discount_amount,

          gst_percentage,
          gst_amount,

          total,
          paid_amount,

          notes
        )
        VALUES (
          $1,$2,$3,
          $4,$5,$6,
          $7,$8,$9,
          $10,$11,
          $12,$13,
          $14
        )
        RETURNING *
        `,
        [
          customer.id,
          customer.name,
          customer.phone,

          finalPaymentStatus,
          order_status,
          payment_method,

          subtotal,
          discount_percentage,
          discount_amount,

          gst_percentage,
          gst_amount,

          total,
          final_paid_amount,

          notes,
        ],
      );

      const order = orderResult.rows[0];

      // ======================================
      // INSERT ITEMS
      // ======================================

      for (const item of processedItems) {
        await client.query(
          `
        INSERT INTO order_items (
          order_id,
          product_id,
          product_name,

          quantity,
          unit_price,
          total_price
        )
        VALUES (
          $1,$2,$3,
          $4,$5,$6
        )
        `,
          [
            order.id,

            item.product_id,

            `${item.product_name} ${item.pouch_volume}ml`,

            // store pieces
            item.quantity,

            // bundle price
            item.unit_price,

            item.total_price,
          ],
        );

        // ======================================
        // REDUCE STOCK
        // ======================================

        await client.query(
          `
        UPDATE products
        SET
          quantity = quantity - $1,
          updated_at = NOW()
        WHERE id = $2
        `,
          [item.quantity, item.product_id],
        );

        // ======================================
        // PRODUCT TRANSACTION
        // ======================================

        await client.query(
          `
        INSERT INTO product_transactions (
          product_id,
          change,
          type,
          note
        )
        VALUES (
          $1,$2,$3,$4
        )
        `,
          [
            item.product_id,
            -item.quantity,
            "sale",
            `Order ${order.order_code}`,
          ],
        );
      }

      // ======================================
      // CUSTOMER BALANCE
      // ======================================

      const due_amount = total - final_paid_amount;

      if (due_amount > 0) {
        await client.query(
          `
        UPDATE customers
        SET
          current_balance =
            current_balance + $1,
          updated_at = NOW()
        WHERE id = $2
        `,
          [due_amount, customer.id],
        );
      }

      await client.query("COMMIT");

      res.status(201).json({
        success: true,
        message: "Order created successfully ✅",
        data: order,
      });
    } catch (err) {
      await client.query("ROLLBACK");

      console.error(err);

      res.status(400).json({
        success: false,
        error: err.message,
      });
    } finally {
      client.release();
    }
  },
);

//
// ======================================
// GET ALL ORDERS
// ======================================
//

router.get("/", authMiddleware, async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      search = "",
      status,
      payment_status,
    } = req.query;

    const pageNum = Number(page);
    const limitNum = Number(limit);
    const offset = (pageNum - 1) * limitNum;

    let whereClause = `
      FROM orders
      WHERE is_deleted = false
    `;

    const values = [];
    let i = 1;

    // SEARCH
    if (search) {
      whereClause += `
        AND (
          LOWER(order_code) LIKE LOWER($${i})
          OR LOWER(customer_name) LIKE LOWER($${i})
          OR LOWER(customer_phone) LIKE LOWER($${i})
        )
      `;

      values.push(`%${search}%`);
      i++;
    }

    // ORDER STATUS
    if (status) {
      whereClause += `
        AND order_status = $${i}
      `;

      values.push(status);
      i++;
    }

    // PAYMENT STATUS
    if (payment_status) {
      whereClause += `
        AND payment_status = $${i}
      `;

      values.push(payment_status);
      i++;
    }

    const ordersQuery = `
      SELECT
        id,
        order_code,
        customer_name,
        customer_phone,
        order_status,
        payment_status,
        subtotal,
        discount_amount,
        gst_amount,
        total,
        paid_amount,
        due_amount,
        order_date,
        created_at

      ${whereClause}

      ORDER BY created_at DESC

      LIMIT $${i}
      OFFSET $${i + 1}
    `;

    const countQuery = `
      SELECT COUNT(*) AS total
      ${whereClause}
    `;

    const [ordersResult, countResult] = await Promise.all([
      pool.query(ordersQuery, [...values, limitNum, offset]),
      pool.query(countQuery, values),
    ]);

    const total = Number(countResult.rows[0].total);

    res.json({
      success: true,
      data: ordersResult.rows,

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
// ======================================
// CUSTOMER ORDER HISTORY
// ======================================
//
router.get(
  "/customer/:customerId/history",
  authMiddleware,
  async (req, res) => {
    try {
      const { customerId } = req.params;

      const { page = 1, limit = 10 } = req.query;

      const pageNum = Number(page);
      const limitNum = Number(limit);
      const offset = (pageNum - 1) * limitNum;

      // ======================================
      // CUSTOMER
      // ======================================

      const customerResult = await pool.query(
        `
      SELECT
        c.id,
        c.name,
        c.phone,
        c.created_at,

        COALESCE((
          SELECT SUM(o.total - o.paid_amount)
          FROM orders o
          WHERE o.customer_id = c.id
          AND o.order_status != 'cancelled'
          AND o.is_deleted = false
        ), 0)::numeric(12,2)
        AS current_balance

      FROM customers c
      WHERE c.id = $1
      `,
        [customerId],
      );

      if (!customerResult.rows.length) {
        return res.status(404).json({
          success: false,
          error: "Customer not found",
        });
      }

      const customer = customerResult.rows[0];

      // ======================================
      // SUMMARY
      // ======================================

      const summaryResult = await pool.query(
        `
      SELECT
        COUNT(*) FILTER (
          WHERE order_status != 'cancelled'
        )::int AS total_orders,

        COALESCE(
          SUM(
            CASE
              WHEN order_status != 'cancelled'
              THEN total
              ELSE 0
            END
          ),
          0
        )::numeric(12,2)
        AS total_spent,

        COALESCE(
          SUM(
            CASE
              WHEN order_status != 'cancelled'
              THEN (total - paid_amount)
              ELSE 0
            END
          ),
          0
        )::numeric(12,2)
        AS total_due,

        MAX(created_at) AS last_order_date

      FROM orders

      WHERE customer_id = $1
      AND is_deleted = false
      `,
        [customerId],
      );

      // ======================================
      // ORDERS + COUNT
      // ======================================

      const [ordersResult, countResult] = await Promise.all([
        pool.query(
          `
        SELECT
          id,
          order_code,
          order_status,
          payment_status,

          subtotal,
          discount_amount,
          gst_amount,

          total,
          paid_amount,

          (total - paid_amount)::numeric(12,2)
            AS due_amount,

          payment_method,
          order_date,
          created_at

        FROM orders

        WHERE customer_id = $1
        AND is_deleted = false

        ORDER BY created_at DESC

        LIMIT $2
        OFFSET $3
        `,
          [customerId, limitNum, offset],
        ),

        pool.query(
          `
        SELECT COUNT(*) AS total

        FROM orders

        WHERE customer_id = $1
        AND is_deleted = false
        `,
          [customerId],
        ),
      ]);

      // ======================================
      // RECENT PRODUCTS
      // ======================================

      const productsResult = await pool.query(
        `
      SELECT
        oi.product_name,

        SUM(oi.quantity)::int AS total_quantity,

        COUNT(*)::int AS total_orders

      FROM order_items oi

      JOIN orders o
        ON o.id = oi.order_id

      WHERE o.customer_id = $1
      AND o.is_deleted = false
      AND o.order_status != 'cancelled'

      GROUP BY oi.product_name

      ORDER BY total_orders DESC

      LIMIT 5
      `,
        [customerId],
      );

      const totalOrders = Number(countResult.rows[0].total);

      // ======================================
      // RESPONSE
      // ======================================

      res.json({
        success: true,

        data: {
          customer,

          summary: summaryResult.rows[0],

          recent_products: productsResult.rows,

          orders: ordersResult.rows,
        },

        page: pageNum,

        limit: limitNum,

        totalOrders,

        totalPages: Math.ceil(totalOrders / limitNum),
      });
    } catch (err) {
      console.error(err);

      res.status(500).json({
        success: false,
        error: err.message,
      });
    }
  },
);

//
// ======================================
// GET SINGLE ORDER
// ======================================
//
router.get("/:id", authMiddleware, async (req, res) => {
  try {
    // ORDER

    const orderResult = await pool.query(
      `
        SELECT *
        FROM orders
        WHERE id = $1
        `,
      [req.params.id],
    );

    if (!orderResult.rows.length) {
      return res.status(404).json({
        success: false,
        error: "Order not found",
      });
    }

    // ITEMS

    const itemsResult = await pool.query(
      `
        SELECT *
        FROM order_items
        WHERE order_id = $1
        ORDER BY created_at ASC
        `,
      [req.params.id],
    );

    res.json({
      success: true,
      data: {
        ...orderResult.rows[0],

        items: itemsResult.rows,
      },
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

//
// ======================================
// UPDATE ORDER STATUS
// ======================================
//

router.patch(
  "/:id/status",
  authMiddleware,
  authorizeRoles("admin", "manager", "staff"),
  blockDemoUser,
  async (req, res) => {
    try {
      const { order_status } = req.body;

      // ======================================
      // VALIDATION
      // ======================================

      const validStatuses = [
        "pending",
        "confirmed",
        "processing",
        "shipped",
        "delivered",
        "completed",
        "cancelled",
        "returned",
      ];

      if (!validStatuses.includes(order_status)) {
        return res.status(400).json({
          success: false,
          error: "Invalid order status",
        });
      }

      // ======================================
      // UPDATE
      // ======================================

      const result = await pool.query(
        `
      UPDATE orders
      SET
        order_status = $1,
        updated_at = NOW()
      WHERE id = $2
      RETURNING *
      `,
        [order_status, req.params.id],
      );

      // ======================================
      // NOT FOUND
      // ======================================

      if (!result.rows.length) {
        return res.status(404).json({
          success: false,
          error: "Order not found",
        });
      }

      res.json({
        success: true,
        message: "Order status updated ✅",
        data: result.rows[0],
      });
    } catch (err) {
      console.error(err);

      res.status(500).json({
        success: false,
        error: err.message,
      });
    }
  },
);

//
// ======================================
// UPDATE PAYMENT STATUS
// ======================================
//

router.patch(
  "/:id/payment",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const { payment_status, paid_amount, payment_method = null } = req.body;

      // ======================================
      // VALIDATION
      // ======================================

      const validPaymentStatuses = ["unpaid", "partial", "paid"];

      if (!validPaymentStatuses.includes(payment_status)) {
        throw new Error("Invalid payment status");
      }

      // ======================================
      // GET ORDER + LOCK
      // ======================================

      const orderResult = await client.query(
        `
      SELECT *
      FROM orders
      WHERE id = $1
      FOR UPDATE
      `,
        [req.params.id],
      );

      if (!orderResult.rows.length) {
        throw new Error("Order not found");
      }

      const order = orderResult.rows[0];

      // ======================================
      // CANCELLED ORDER CHECK
      // ======================================

      if (order.order_status === "cancelled") {
        throw new Error("Cannot update cancelled order payment");
      }

      // ======================================
      // FINAL PAID AMOUNT
      // ======================================

      let finalPaidAmount = Number(order.paid_amount || 0);

      // ======================================
      // UNPAID
      // ======================================

      if (payment_status === "unpaid") {
        finalPaidAmount = 0;
      }

      // ======================================
      // PAID
      // ======================================
      else if (payment_status === "paid") {
        finalPaidAmount = Number(order.total);
      }

      // ======================================
      // PARTIAL
      // ======================================
      else if (payment_status === "partial") {
        finalPaidAmount = Number(paid_amount || 0);

        if (finalPaidAmount <= 0 || finalPaidAmount >= Number(order.total)) {
          throw new Error("Partial payment must be between 1 and total amount");
        }
      }

      // ======================================
      // EXTRA VALIDATION
      // ======================================

      if (finalPaidAmount > Number(order.total)) {
        throw new Error("Paid amount cannot exceed total");
      }

      // ======================================
      // UPDATE ORDER
      // ======================================

      const result = await client.query(
        `
      UPDATE orders
      SET
        payment_status = $1,
        paid_amount = $2,
        payment_method = $3,
        updated_at = NOW()

      WHERE id = $4

      RETURNING *
      `,
        [payment_status, finalPaidAmount, payment_method, req.params.id],
      );

      // ======================================
      // RECALCULATE CUSTOMER BALANCE
      // ======================================

      await client.query(
        `
      UPDATE customers c
      SET
        current_balance = COALESCE((
          SELECT SUM(o.due_amount)
          FROM orders o
          WHERE o.customer_id = c.id
          AND o.order_status != 'cancelled'
          AND o.is_deleted = false
        ), 0),

        updated_at = NOW()

      WHERE c.id = $1
      `,
        [order.customer_id],
      );

      // ======================================
      // COMMIT
      // ======================================

      await client.query("COMMIT");

      res.json({
        success: true,
        message: "Payment updated ✅",
        data: result.rows[0],
      });
    } catch (err) {
      await client.query("ROLLBACK");

      console.error(err);

      res.status(400).json({
        success: false,
        error: err.message,
      });
    } finally {
      client.release();
    }
  },
);
//

//
// ======================================
// CANCEL ORDER
// ======================================
//

router.patch(
  "/:id/cancel",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // ======================================
      // GET ORDER + LOCK
      // ======================================

      const orderResult = await client.query(
        `
      SELECT *
      FROM orders
      WHERE id = $1
      FOR UPDATE
      `,
        [req.params.id],
      );

      if (!orderResult.rows.length) {
        throw new Error("Order not found");
      }

      const order = orderResult.rows[0];

      // ======================================
      // ALREADY CANCELLED
      // ======================================

      if (order.order_status === "cancelled") {
        throw new Error("Order already cancelled");
      }

      // ======================================
      // GET ORDER ITEMS
      // ======================================

      const itemsResult = await client.query(
        `
      SELECT *
      FROM order_items
      WHERE order_id = $1
      `,
        [req.params.id],
      );

      const items = itemsResult.rows;

      // ======================================
      // RESTORE STOCK
      // ======================================

      for (const item of items) {
        // RESTORE PRODUCT STOCK

        const productUpdate = await client.query(
          `
        UPDATE products
        SET
          quantity = quantity + $1,
          updated_at = NOW()
        WHERE id = $2
        RETURNING *
        `,
          [item.quantity, item.product_id],
        );

        if (!productUpdate.rows.length) {
          throw new Error("Product not found while restoring stock");
        }

        // PRODUCT TRANSACTION

        await client.query(
          `
        INSERT INTO product_transactions (
          product_id,
          change,
          type,
          note
        )
        VALUES (
          $1,$2,$3,$4
        )
        `,
          [
            item.product_id,

            item.quantity,

            "return",

            `Cancelled Order ${order.order_code}`,
          ],
        );
      }

      // ======================================
      // REMOVE CUSTOMER DUE
      // ======================================

      if (Number(order.due_amount) > 0) {
        await client.query(
          `
        UPDATE customers
        SET
          current_balance =
            GREATEST(
              current_balance - $1,
              0
            ),
          updated_at = NOW()
        WHERE id = $2
        `,
          [order.due_amount, order.customer_id],
        );
      }

      // ======================================
      // UPDATE ORDER
      // ======================================

      const cancelledOrderResult = await client.query(
        `
      UPDATE orders
      SET
        order_status = 'cancelled',

        -- make due_amount = 0
        total = paid_amount,

        payment_status =
          CASE
            WHEN paid_amount > 0
            THEN 'paid'
            ELSE 'unpaid'
          END,

        updated_at = NOW()

      WHERE id = $1

      RETURNING *
      `,
        [req.params.id],
      );

      // ======================================
      // COMMIT
      // ======================================

      await client.query("COMMIT");

      res.json({
        success: true,
        message: "Order cancelled and stock restored successfully ✅",
        data: cancelledOrderResult.rows[0],
      });
    } catch (err) {
      await client.query("ROLLBACK");

      console.error(err);

      res.status(400).json({
        success: false,
        error: err.message,
      });
    } finally {
      client.release();
    }
  },
);
//
// ======================================
// DELETE ORDER
// ======================================
//

router.delete(
  "/:id",
  authMiddleware,
  authorizeRoles("admin"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // ORDER

      const orderResult = await client.query(
        `
          SELECT *
          FROM orders
          WHERE id = $1
          FOR UPDATE
          `,
        [req.params.id],
      );

      if (!orderResult.rows.length) {
        throw new Error("Order not found");
      }

      const order = orderResult.rows[0];

      if (order.is_deleted) {
        throw new Error("Order already deleted");
      }

      // ITEMS

      const itemsResult = await client.query(
        `
          SELECT *
          FROM order_items
          WHERE order_id = $1
          `,
        [req.params.id],
      );

      // ======================================
      // RESTORE STOCK
      // ======================================

      for (const item of itemsResult.rows) {
        await client.query(
          `
          UPDATE products
          SET
            quantity =
              quantity + $1,
            updated_at = NOW()
          WHERE id = $2
          `,
          [item.quantity, item.product_id],
        );

        await client.query(
          `
          INSERT INTO product_transactions (
            product_id,
            change,
            type,
            note
          )
          VALUES (
            $1,$2,$3,$4
          )
          `,
          [
            item.product_id,

            item.quantity,

            "return",

            `Deleted Order ${order.order_code}`,
          ],
        );
      }

      // ======================================
      // CUSTOMER BALANCE
      // ======================================

      if (order.due_amount > 0) {
        await client.query(
          `
          UPDATE customers
          SET
            current_balance =
              GREATEST(
                current_balance - $1,
                0
              ),
            updated_at = NOW()
          WHERE id = $2
          `,
          [order.due_amount, order.customer_id],
        );
      }

      // ======================================
      // SOFT DELETE
      // ======================================

      await client.query(
        `
        UPDATE orders
        SET
          is_deleted = true,
          updated_at = NOW()
        WHERE id = $1
        `,
        [req.params.id],
      );

      await client.query("COMMIT");

      res.json({
        success: true,
        message: "Order deleted successfully ✅",
      });
    } catch (err) {
      await client.query("ROLLBACK");

      res.status(400).json({
        success: false,
        error: err.message,
      });
    } finally {
      client.release();
    }
  },
);

export default router;
