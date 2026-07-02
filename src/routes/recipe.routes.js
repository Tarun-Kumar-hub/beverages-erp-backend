import { authMiddleware, authorizeRoles } from "../middleware/auth.js";
import express from "express";
import { pool } from "../config/db.js";
import Joi from "joi";
import { blockDemoUser } from "../middleware/demo.js";

const router = express.Router();

// ===============================
// VALIDATION
// ===============================
const recipeSchema = Joi.object({
  flavour: Joi.string().trim().min(2).required(),

  items: Joi.array()
    .items(
      Joi.object({
        material_id: Joi.string().uuid().required(),
        quantity: Joi.number().positive().required(),
        unit: Joi.string().valid("g", "kg", "ml", "l", "pcs").required(),
      }),
    )
    .min(1)
    .required(),
});

// ===============================
// ➕ CREATE RECIPE
// ===============================
router.post(
  "/",
  authMiddleware,
  authorizeRoles("admin", "manager"),
  blockDemoUser,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { error, value } = recipeSchema.validate(req.body);

      if (error) {
        return res.status(400).json({
          message: error.details[0].message,
        });
      }

      const { flavour, items } = value;

      await client.query("BEGIN");

      // ✅ create recipe
      const recipeResult = await client.query(
        `INSERT INTO recipes (flavour)
       VALUES ($1)
       RETURNING *`,
        [flavour],
      );

      const recipeId = recipeResult.rows[0].id;

      // 🔍 Validate materials (NO packaging allowed)
      const materialCheck = await client.query(
        `SELECT id, type FROM materials WHERE id = ANY($1)`,
        [items.map((i) => i.material_id)],
      );

      for (const m of materialCheck.rows) {
        if (m.type === "packaging") {
          throw new Error("Packaging materials not allowed in recipe");
        }
      }

      // ✅ insert items
      await Promise.all(
        items.map((item) =>
          client.query(
            `INSERT INTO recipe_items 
           (recipe_id, material_id, quantity, unit)
           VALUES ($1,$2,$3,$4)`,
            [recipeId, item.material_id, item.quantity, item.unit],
          ),
        ),
      );

      await client.query("COMMIT");

      res.json({ message: "Recipe created", recipeId });
    } catch (err) {
      await client.query("ROLLBACK");

      console.error(err);

      if (err.code === "23505") {
        return res.status(400).json({
          message: "Recipe already exists",
        });
      }

      res.status(400).json({ message: err.message });
    } finally {
      client.release();
    }
  },
);

// ===============================
// 📋 GET RECIPES
// ===============================
// router.get("/", async (req, res) => {
//   try {
//     const result = await pool.query(`
//       SELECT
//         r.id,
//         r.flavour,
//         json_agg(
//           json_build_object(
//             'material_id', m.id,
//             'material_name', m.name,
//             'quantity', ri.quantity,
//             'unit', ri.unit
//           )
//         ) AS materials
//       FROM recipes r
//       JOIN recipe_items ri ON r.id = ri.recipe_id
//       JOIN materials m ON m.id = ri.material_id
//       GROUP BY r.id
//       ORDER BY r.created_at DESC
//     `);

//     res.json(result.rows);
//   } catch (err) {
//     res.status(500).json({ message: "Error fetching recipes" });
//   }
// });

router.get("/", authMiddleware, async (req, res) => {
  try {
    const { search = "" } = req.query;

    const values = [];
    let whereClause = "";

    if (search) {
      values.push(`%${search}%`);
      whereClause = `WHERE r.flavour ILIKE $1`;
    }

    const result = await pool.query(
      `
      SELECT
        r.id,
        r.flavour,

        json_agg(
          json_build_object(
            'material_id', m.id,
            'material_name', m.name,
            'quantity', ri.quantity,
            'unit', ri.unit
          )
        ) AS materials

      FROM recipes r

      JOIN recipe_items ri
      ON r.id = ri.recipe_id

      JOIN materials m
      ON m.id = ri.material_id

      ${whereClause}

      GROUP BY r.id

      ORDER BY r.created_at DESC
      `,
      values,
    );

    res.json(result.rows);
  } catch (err) {
    console.error(err);

    res.status(500).json({
      message: "Error fetching recipes",
    });
  }
});
// ===============================
// ✏️ UPDATE RECIPE (FULL SAFE)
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

      const { error, value } = recipeSchema.validate(req.body);

      if (error) {
        return res.status(400).json({
          message: error.details[0].message,
        });
      }

      const { flavour, items } = value;

      await client.query("BEGIN");

      // update recipe
      await client.query(
        `UPDATE recipes 
       SET flavour=$1, updated_at=NOW()
       WHERE id=$2`,
        [flavour, id],
      );

      // delete old items
      await client.query(`DELETE FROM recipe_items WHERE recipe_id=$1`, [id]);

      // insert new items
      await Promise.all(
        items.map((item) =>
          client.query(
            `INSERT INTO recipe_items 
           (recipe_id, material_id, quantity, unit)
           VALUES ($1,$2,$3,$4)`,
            [id, item.material_id, item.quantity, item.unit],
          ),
        ),
      );

      await client.query("COMMIT");

      res.json({ message: "Recipe updated" });
    } catch (err) {
      await client.query("ROLLBACK");
      res.status(400).json({ message: err.message });
    } finally {
      client.release();
    }
  },
);

// ===============================
// ❌ DELETE RECIPE
// ===============================
router.delete(
  "/:id",
  authMiddleware,
  authorizeRoles("admin"),
  blockDemoUser,
  async (req, res) => {
    try {
      const { id } = req.params;

      //  Check if used in containers
      const containerCheck = await pool.query(
        `SELECT container_code 
       FROM containers 
       WHERE recipe_id = $1 
       LIMIT 1`,
        [id],
      );

      if (containerCheck.rows.length > 0) {
        return res.status(400).json({
          message: `Recipe used in container ${containerCheck.rows[0].container_code}`,
        });
      }

      // Safe to delete
      await pool.query(`DELETE FROM recipes WHERE id=$1`, [id]);

      res.json({ message: "Recipe deleted" });
    } catch (err) {
      console.error(err);

      res.status(500).json({
        message: "Error deleting recipe",
      });
    }
  },
);

export default router;
