// 🔑 Key Idea:
// ERP Dashboard KPI API
// - optimized aggregate queries
// - parallel execution
// - clean dashboard response
// - production-ready structure
import { authMiddleware, authorizeRoles } from "../middleware/auth.js";
import express from "express";
import { pool } from "../config/db.js";

const router = express.Router();

// ===============================
// 📊 DASHBOARD KPIs
// ===============================
router.get("/kpis", authMiddleware, async (req, res) => {
  const client = await pool.connect();

  try {
    // ======================================
    // RUN ALL KPI QUERIES IN PARALLEL
    // ======================================

    const [
      revenueResult,
      ordersResult,
      pendingPaymentsResult,
      lowStockMaterialsResult,
      lowStockProductsResult,
      activeContainersResult,
      totalProductsStockResult,
    ] = await Promise.all([
      // ======================================
      // 💰 TODAY REVENUE
      // ======================================

      client.query(`
        SELECT 
          COALESCE(SUM(total), 0) AS revenue
        FROM orders
        WHERE order_date = CURRENT_DATE
          AND is_deleted = false
      `),

      // ======================================
      // 🧾 TODAY ORDERS
      // ======================================

      client.query(`
        SELECT 
          COUNT(*) AS total_orders
        FROM orders
        WHERE order_date = CURRENT_DATE
          AND is_deleted = false
      `),

      // ======================================
      // 💳 PENDING PAYMENTS
      // ======================================

      client.query(`
        SELECT 
          COALESCE(SUM(due_amount), 0) AS pending
        FROM orders
        WHERE payment_status != 'paid'
          AND is_deleted = false
      `),

      // ======================================
      // ⚠ LOW STOCK MATERIALS
      // ======================================

      client.query(`
        SELECT 
          COUNT(*) AS low_stock_materials
        FROM materials
        WHERE quantity <= min_threshold
      `),

      // ======================================
      // 📦 LOW STOCK PRODUCTS
      // ======================================

      client.query(`
        SELECT 
          COUNT(*) AS low_stock_products
        FROM products
        WHERE quantity <= low_stock_threshold
          AND is_active = true
      `),

      // ======================================
      // 🛢 ACTIVE CONTAINERS
      // ======================================

      client.query(`
        SELECT 
          COUNT(*) AS active_containers
        FROM containers
        WHERE status = 'active'
      `),

      // ======================================
      // 📦 TOTAL PRODUCTS STOCK
      // ======================================

      client.query(`
        SELECT 
          COALESCE(SUM(quantity), 0) AS total_stock
        FROM products
        WHERE is_active = true
      `),
    ]);

    // ======================================
    // RESPONSE
    // ======================================

    res.json({
      today_revenue: Number(revenueResult.rows[0].revenue),

      today_orders: Number(ordersResult.rows[0].total_orders),

      pending_payments: Number(pendingPaymentsResult.rows[0].pending),

      low_stock_materials: Number(
        lowStockMaterialsResult.rows[0].low_stock_materials,
      ),

      low_stock_products: Number(
        lowStockProductsResult.rows[0].low_stock_products,
      ),

      active_containers: Number(
        activeContainersResult.rows[0].active_containers,
      ),

      total_products_stock: Number(
        totalProductsStockResult.rows[0].total_stock,
      ),
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      message: "Dashboard KPI fetch error",
    });
  } finally {
    client.release();
  }
});

/*
========================================
Time Complexity
========================================

- All queries use indexes
- Queries execute in parallel using Promise.all()
- Very fast for dashboard rendering

========================================
Recommended Future KPIs
========================================

- monthly_revenue
- completed_orders
- cancelled_orders
- top_selling_product
- production_today
- packaging_today
- total_customers
- unpaid_orders

========================================
Recommended Route
========================================

GET /api/dashboard/kpis
*/

// 🔑 Key Idea:
// ERP Dashboard Sales Chart API
// - daily revenue analytics
// - grouped by date
// - supports 7 / 30 / custom days
// - optimized aggregation query

/*
========================================
Example Route
========================================

GET /api/dashboard/sales-chart

GET /api/dashboard/sales-chart?days=30

========================================
Example Response
========================================

[
  {
    "date": "2026-05-20",
    "revenue": 18500,
    "orders": 12
  },
  {
    "date": "2026-05-21",
    "revenue": 22300,
    "orders": 18
  }
]

========================================
Frontend Usage
========================================

Use with:
- recharts
- line chart
- bar chart
- area chart

========================================
Recommended Chart
========================================

<ResponsiveContainer width="100%" height={300}>
  <AreaChart data={data}>
    <CartesianGrid strokeDasharray="3 3" />
    <XAxis dataKey="date" />
    <YAxis />
    <Tooltip />
    <Area
      type="monotone"
      dataKey="revenue"
      stroke="#2563eb"
      fill="#93c5fd"
    />
  </AreaChart>
</ResponsiveContainer>

========================================
Time Complexity
========================================

O(n)

Very fast because:
- grouped query
- indexed order_date
- aggregated only
*/

// 🔑 Key Idea:
// ERP Dashboard Order Status API
// - status distribution analytics
// - optimized grouped query
// - perfect for pie / donut charts

// ===============================
// 🧾 ORDER STATUS
// ===============================
router.get("/order-status", authMiddleware, async (req, res) => {
  const client = await pool.connect();

  try {
    // ======================================
    // QUERY
    // ======================================

    const result = await client.query(`
      SELECT
        order_status,
        COUNT(*) AS total

      FROM orders

      WHERE is_deleted = false

      GROUP BY order_status

      ORDER BY total DESC
    `);

    // ======================================
    // FORMAT RESPONSE
    // ======================================

    const formatted = result.rows.map((item) => ({
      status: item.order_status,

      count: Number(item.total),
    }));

    // ======================================
    // RESPONSE
    // ======================================

    res.json(formatted);
  } catch (err) {
    console.error(err);

    res.status(500).json({
      message: "Order status fetch error",
    });
  } finally {
    client.release();
  }
});

/*
========================================
Example Route
========================================

GET /api/dashboard/order-status

========================================
Example Response
========================================

[
  {
    "status": "pending",
    "count": 12
  },
  {
    "status": "processing",
    "count": 8
  },
  {
    "status": "completed",
    "count": 20
  },
  {
    "status": "cancelled",
    "count": 2
  }
]

========================================
Frontend Usage
========================================

Perfect for:
- Pie Chart
- Donut Chart
- Radial Chart

========================================
Recharts Example
========================================

<PieChart width={400} height={300}>
  <Pie
    data={data}
    dataKey="count"
    nameKey="status"
    outerRadius={100}
    label
  >
    {data.map((entry, index) => (
      <Cell key={index} />
    ))}
  </Pie>

  <Tooltip />
</PieChart>

========================================
Supported Statuses
========================================

- pending
- confirmed
- processing
- shipped
- delivered
- completed
- cancelled
- returned

========================================
Time Complexity
========================================

O(n)

Fast because:
- GROUP BY aggregation
- indexed order_status
- small response payload
*/

// 🔑 Key Idea:
// ERP Dashboard Low Stock API
// - combines materials + products
// - alerts for low inventory
// - optimized queries
// - dashboard-ready response

// ===============================
// ⚠ LOW STOCK ALERTS
// ===============================
router.get(
  "/low-stock",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  async (req, res) => {
    const client = await pool.connect();

    try {
      // ======================================
      // RUN QUERIES IN PARALLEL
      // ======================================

      const [materialsResult, productsResult] = await Promise.all([
        // ======================================
        // 🧪 LOW STOCK MATERIALS
        // ======================================

        client.query(`
        SELECT
          id,
          name,
          quantity,
          unit,
          min_threshold

        FROM materials

        WHERE quantity <= min_threshold

        ORDER BY quantity ASC
      `),

        // ======================================
        // 📦 LOW STOCK PRODUCTS
        // ======================================

        client.query(`
        SELECT
          p.id,
          r.flavour,
          p.pouch_volume,
          p.quantity,
          p.low_stock_threshold

        FROM products p

        JOIN recipes r
        ON r.id = p.recipe_id

        WHERE p.quantity <= p.low_stock_threshold
          AND p.is_active = true

        ORDER BY p.quantity ASC
      `),
      ]);

      // ======================================
      // RESPONSE
      // ======================================

      res.json({
        materials: materialsResult.rows,

        products: productsResult.rows,
      });
    } catch (err) {
      console.error(err);

      res.status(500).json({
        message: "Low stock fetch error",
      });
    } finally {
      client.release();
    }
  },
);

/*
========================================
Example Route
========================================

GET /api/dashboard/low-stock

========================================
Example Response
========================================

{
  "materials": [
    {
      "id": "...",
      "name": "Citric Acid",
      "quantity": 2,
      "unit": "kg",
      "min_threshold": 5
    }
  ],

  "products": [
    {
      "id": "...",
      "flavour": "Mango",
      "pouch_volume": 250,
      "quantity": 3,
      "low_stock_threshold": 10
    }
  ]
}

========================================
Frontend UI
========================================

⚠ Low Stock Materials
⚠ Low Stock Products

Perfect for:
- alert cards
- warning tables
- dashboard side panels

========================================
Time Complexity
========================================

O(n)

Fast because:
- indexed stock columns
- small dashboard payload
*/

// 🔑 Key Idea:
// ERP Dashboard Recent Activity API
// - combines orders
// - inventory transactions
// - product transactions
// - unified timeline feed

// 🔑 Key Idea:
// ERP Dashboard Container Status API
// - active container monitoring
// - remaining volume tracking
// - progress percentage
// - dashboard visualization ready

// ===============================
// 🛢 CONTAINER STATUS
// ===============================
router.get("/container-status", authMiddleware, async (req, res) => {
  const client = await pool.connect();

  try {
    // ======================================
    // QUERY
    // ======================================

    const result = await client.query(`
      SELECT
        c.id,
        c.container_code,
        c.size,
        c.used_volume,
        c.status,
        c.batch_no,

        r.flavour,

        ROUND(
          (
            (
              (c.size * 1000 - c.used_volume)
              /
              (c.size * 1000)
            ) * 100
          ),
          2
        ) AS remaining_percentage,

        (c.size * 1000 - c.used_volume)
        AS remaining_volume

      FROM containers c

      JOIN recipes r
      ON r.id = c.recipe_id

      WHERE c.status = 'active'

      ORDER BY remaining_percentage ASC
    `);

    // ======================================
    // RESPONSE
    // ======================================

    res.json(result.rows);
  } catch (err) {
    console.error(err);

    res.status(500).json({
      message: "Container status fetch error",
    });
  } finally {
    client.release();
  }
});

/*
========================================
Example Route
========================================

GET /api/dashboard/container-status

========================================
Example Response
========================================

[
  {
    "id": "...",
    "container_code": "CON-001",
    "flavour": "Mango",
    "size": 50,
    "used_volume": 12000,
    "remaining_volume": 38000,
    "remaining_percentage": 76,
    "status": "active",
    "batch_no": "BATCH-001"
  }
]

========================================
Frontend UI
========================================

CON-001
Mango
████████░░ 76%

38L Remaining

Perfect for:
- progress cards
- manufacturing dashboard
- production monitoring

========================================
Volume Logic
========================================

size = liters
used_volume = ml

remaining =
(size * 1000) - used_volume

========================================
Time Complexity
========================================

O(n)

Fast because:
- indexed recipe_id
- filtered active containers
- lightweight aggregation
*/
// 🔑 Key Idea:
// ERP Dashboard Top Products API
// - best selling products
// - sales analytics
// - grouped aggregation
// - chart/table ready

// ===============================
// 🏆 TOP PRODUCTS
// ===============================
router.get("/top-products", authMiddleware, async (req, res) => {
  const client = await pool.connect();

  try {
    // ======================================
    // QUERY PARAMS
    // ======================================

    const limit = Number(req.query.limit) || 5;

    // ======================================
    // QUERY
    // ======================================

    const result = await client.query(
      `
      SELECT
        oi.product_id,

        oi.product_name,

        SUM(oi.quantity) AS total_sold,

        SUM(oi.total_price) AS revenue

      FROM order_items oi

      JOIN orders o
      ON o.id = oi.order_id

      WHERE o.is_deleted = false

      GROUP BY
        oi.product_id,
        oi.product_name

      ORDER BY total_sold DESC

      LIMIT $1
      `,
      [limit],
    );

    // ======================================
    // FORMAT RESPONSE
    // ======================================

    const formatted = result.rows.map((item) => ({
      product_id: item.product_id,

      product_name: item.product_name,

      total_sold: Number(item.total_sold),

      revenue: Number(item.revenue),
    }));

    // ======================================
    // RESPONSE
    // ======================================

    res.json(formatted);
  } catch (err) {
    console.error(err);

    res.status(500).json({
      message: "Top products fetch error",
    });
  } finally {
    client.release();
  }
});

/*
========================================
Example Route
========================================

GET /api/dashboard/top-products

GET /api/dashboard/top-products?limit=10

========================================
Example Response
========================================

[
  {
    "product_id": "...",
    "product_name": "Mango 250ml",
    "total_sold": 450,
    "revenue": 67500
  },

  {
    "product_id": "...",
    "product_name": "Orange 500ml",
    "total_sold": 320,
    "revenue": 80000
  }
]

========================================
Frontend UI
========================================

🥇 Mango 250ml
450 sold

🥈 Orange 500ml
320 sold

Perfect for:
- leaderboard cards
- bar charts
- analytics tables

========================================
Time Complexity
========================================

O(n)

Optimized because:
- grouped aggregation
- indexed order_items.order_id
- indexed order_items.product_id
*/
export default router;
