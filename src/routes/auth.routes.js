import express from "express";
import { pool } from "../config/db.js";
import { supabaseAdmin, supabase } from "../utils/supabase.js";
import { registerSchema, loginSchema } from "../validations/auth.validation.js";
import {
  loginLimiter,
  registerLimiter,
  refreshLimiter,
} from "../middleware/rateLimiter.js";
const router = express.Router();

/*
|--------------------------------------------------------------------------
| REGISTER
|--------------------------------------------------------------------------
*/
router.post("/register", registerLimiter, async (req, res) => {
  try {
    const { error, value } = registerSchema.validate(req.body);

    if (error) {
      return res.status(400).json({
        success: false,
        message: error.details[0].message,
      });
    }

    const { fullName, email, password } = value;

    // Check existing user
    const existingUser = await pool.query(
      "SELECT id FROM users WHERE email = $1",
      [email],
    );

    if (existingUser.rows.length > 0) {
      return res.status(409).json({
        success: false,
        message: "Email already exists",
      });
    }

    // Create user in Supabase Auth
    const { data, error: supabaseError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${process.env.FRONTEND_URL}/login`,
      },
    });

    if (supabaseError) {
      return res.status(400).json({
        success: false,
        message: supabaseError.message,
      });
    }

    const user = data.user;

    // Insert into PostgreSQL
    await pool.query(
      `
      INSERT INTO users (
        id,
        full_name,
        email,
        role,
        is_active
      )
      VALUES ($1,$2,$3,$4,$5)
      `,
      [user.id, fullName, email, "staff", false],
    );

    return res.status(201).json({
      success: true,
      message: "User registered successfully",
    });
  } catch (err) {
    console.error("Register Error:", err);

    return res.status(500).json({
      success: false,
      message: "Registration failed",
    });
  }
});

/*
|--------------------------------------------------------------------------
| LOGIN
|--------------------------------------------------------------------------
*/
router.post("/login", loginLimiter, async (req, res) => {
  try {
    const { error, value } = loginSchema.validate(req.body);

    if (error) {
      return res.status(400).json({
        success: false,
        message: error.details[0].message,
      });
    }

    const { email, password } = value;

    const { data, error: loginError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (loginError) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    if (!data.user?.email_confirmed_at) {
      return res.status(403).json({
        success: false,
        message: "Please verify your email first",
      });
    }
    const dbUser = await pool.query(
      `
      SELECT
        id,
        full_name,
        email,
        role,
        is_active
      FROM users
      WHERE id = $1
      `,
      [data.user.id],
    );

    if (dbUser.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "User profile not found",
      });
    }

    const user = dbUser.rows[0];

    if (!user.is_active) {
      return res.status(403).json({
        success: false,
        message: "Account pending admin approval",
      });
    }

    return res.json({
      success: true,
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (err) {
    console.error("Login Error:", err);

    return res.status(500).json({
      success: false,
      message: "Login failed",
    });
  }
});

/*
|--------------------------------------------------------------------------
| PROFILE
|--------------------------------------------------------------------------
*/
router.get("/profile", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized",
      });
    }

    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data.user) {
      return res.status(401).json({
        success: false,
        message: "Invalid token",
      });
    }

    const result = await pool.query(
      `
      SELECT
        id,
        full_name,
        email,
        role,
        is_active
      FROM users
      WHERE id = $1
      `,
      [data.user.id],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    return res.json({
      success: true,
      user: result.rows[0],
    });
  } catch (err) {
    console.error(err);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch profile",
    });
  }
});

router.post("/refresh", refreshLimiter, async (req, res) => {
  try {
    const { refresh_token } = req.body;

    if (!refresh_token) {
      return res.status(400).json({
        success: false,
        message: "Refresh token is required",
      });
    }

    const { data, error } = await supabase.auth.refreshSession({
      refresh_token,
    });

    if (error || !data.session) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired refresh token",
      });
    }

    return res.status(200).json({
      success: true,
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });
  } catch (err) {
    console.error("Refresh Error:", err);

    return res.status(500).json({
      success: false,
      message: "Failed to refresh token",
    });
  }
});

router.post("/logout", async (req, res) => {
  try {
    return res.status(200).json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (err) {
    console.error("Logout Error:", err);

    return res.status(500).json({
      success: false,
      message: "Logout failed",
    });
  }
});

export default router;
