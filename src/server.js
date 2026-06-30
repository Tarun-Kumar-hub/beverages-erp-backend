import dotenv from "dotenv";
dotenv.config();
import { supabase } from "./utils/supabase.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";

import adminRoutes from "./routes/admin.routes.js";
import materialRoutes from "./routes/material.routes.js";
import recipeRoutes from "./routes/recipe.routes.js";
import containerRoutes from "./routes/container.routes.js";
import packagingRoutes from "./routes/packaging.routes.js";
import productRoutes from "./routes/product.routes.js";
import customerRoutes from "./routes/customer.routes.js";
import orderRoutes from "./routes/order.routes.js";
import dashboardRoutes from "./routes/dashboard.routes.js";
import authRoutes from "./routes/auth.routes.js";
import usersRoutes from "./routes/users.routes.js";

const app = express();

// ====================================
// IMPORTANT FOR RENDER
// ====================================
app.set("trust proxy", 1);

// ====================================
// SECURITY HEADERS
// ====================================
app.use(
  helmet({
    crossOriginResourcePolicy: false,
  }),
);

app.get("/", (req, res) => {
  res.status(200).send("API running 🚀");
});
// ====================================
// GLOBAL RATE LIMITER
// ====================================
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300,

  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: "Too many requests. Please try again later.",
  },
});

app.use(globalLimiter);

// ====================================
// CORS
// ====================================
app.use(
  cors({
    origin: [process.env.FRONTEND_URL],
    credentials: true,
  }),
);
// ====================================
// BODY PARSER
// ====================================
app.use(express.json());

// ====================================
// API ROUTES
// ====================================
app.use("/api/admin", adminRoutes);
app.use("/api/materials", materialRoutes);
app.use("/api/recipes", recipeRoutes);
app.use("/api/containers", containerRoutes);
app.use("/api/packaging", packagingRoutes);
app.use("/api/products", productRoutes);
app.use("/api/customers", customerRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/users", usersRoutes);

// ====================================
// ====================================
// KEEP ALIVE
// ====================================

app.get("/api/keep-alive", async (req, res) => {
  const { data, error } = await supabase
    .from("materials")
    .select("id")
    .limit(1);
  if (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }

  res.json({
    success: true,

    message: "Supabase active",
  });
});

// ====================================
// 404 HANDLER
// ====================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});
// ====================================
// START SERVER
// ====================================

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
