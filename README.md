# Beverage ERP System - Backend

![Node.js](https://img.shields.io/badge/Node.js-Backend-339933?logo=node.js)
![Express.js](https://img.shields.io/badge/Express.js-5-black?logo=express)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Database-336791?logo=postgresql)
![Supabase](https://img.shields.io/badge/Supabase-Authentication-3ECF8E?logo=supabase)

A scalable and secure **RESTful backend** powering the **Beverage ERP System**, developed for beverage manufacturing companies to manage inventory, production workflows, packaging, customers, orders, and business analytics.

Built with **Node.js**, **Express.js**, **PostgreSQL**, and **Supabase**, the backend follows a modular architecture with secure authentication, request validation, relational database design, and production-ready middleware.

---

## 📑 Table of Contents

- [Live API](#-live-api)
- [Deployment](#-deployment)
- [About the Project](#-about-the-project)
- [Highlights](#-highlights)
- [Production Features](#-production-features)
- [API Modules](#-api-modules)
- [Tech Stack](#-tech-stack)
- [Architecture](#-architecture)
- [Project Structure](#-project-structure)
- [Database](#-database)
- [Authentication & Authorization](#-authentication--authorization)
- [Security](#-security)
- [Environment Variables](#️-environment-variables)
- [Installation](#-installation)
- [Available Scripts](#-available-scripts)
- [Related Repository](#-related-repository)
- [Author](#-author)

---

# 🌐 Live API

**Backend**

https://beverages-erp-backend.onrender.com

**Frontend Repository**

https://github.com/Tarun-Kumar-hub/beverages-erp-frontend

---

# 🚀 Deployment

| Component | Platform |
|-----------|----------|
| Backend | Render |
| Database | PostgreSQL (Supabase) |

---

# 📖 About the Project

The Beverage ERP Backend is a production-oriented RESTful API designed to manage every core operation of a beverage manufacturing company.

It exposes secure endpoints for authentication, inventory management, recipes, containers, packaging, product stock, customers, orders, and business analytics while serving data to the React frontend.

---

# ✨ Highlights

- 35+ RESTful APIs
- JWT Authentication
- Role-Based Access Control (RBAC)
- PostgreSQL Relational Database
- 12-Table Normalized Database Design
- Supabase Authentication
- Joi Request Validation
- Secure Middleware
- Modular Route Structure
- Dashboard Analytics APIs

---

# 💡 Production Features

- 🔐 JWT Authentication & Authorization
- 👤 Role-Based Access Control (RBAC)
- 📄 Joi Request Validation
- 🛡 Helmet Security Headers
- 🚦 API Rate Limiting
- 🌐 CORS Configuration
- ⚡ Modular Express Middleware
- 📊 Dashboard Analytics
- 📦 RESTful API Architecture
- 🗄 PostgreSQL Relational Database

---

# 🚀 API Modules

| Module | Description |
|---------|-------------|
| 🔐 Authentication | Login, Registration, Email Verification |
| 📊 Dashboard | KPIs & Business Analytics |
| 📦 Materials | Raw Material Management |
| 📜 Inventory History | Inventory Transactions |
| 🧪 Recipes | Recipe Management |
| 🛢 Containers | Container Management |
| 📦 Packaging | Packaging Management |
| 📦 Product Stock | Finished Product Inventory |
| 👥 Customers | Customer Management |
| 🛒 Orders | Order Management |

---

# 🛠 Tech Stack

### Runtime
- Node.js

### Framework
- Express.js

### Database
- PostgreSQL
- Supabase

### Validation
- Joi

### Security
- Helmet
- Express Rate Limit
- CORS

### Database Driver
- pg

### Environment
- dotenv

### API Testing
- Postman

---

# 🏗 Architecture

```text
                React Frontend
                      │
                Axios API Client
                      │
              Express REST API
                      │
      Authentication & Middleware
                      │
        Business Logic & Routes
                      │
             PostgreSQL Database
                      │
                 Supabase
```

---

# 📂 Project Structure

```text
src
├── config          # Database configuration
├── middleware      # Authentication & Security Middleware
├── routes          # REST API Routes
├── utils           # Utility functions
├── validations     # Joi Validation Schemas
└── server.js       # Application Entry Point
```

---

# 🗄 Database

The backend uses a normalized PostgreSQL database consisting of multiple interconnected tables supporting:

- Users
- Materials
- Inventory Transactions
- Recipes
- Recipe Items
- Containers
- Packaging
- Product Stock
- Customers
- Orders
- Order Items
- Activity Logs

---

# 🔒 Authentication & Authorization

The backend implements secure authentication using:

- JWT Authentication
- Role-Based Access Control (RBAC)
- Protected Routes
- Authentication Middleware
- Secure API Access
- Request Validation

---

# 🛡 Security

Production-ready security features include:

- Helmet Security Headers
- API Rate Limiting
- CORS Protection
- Environment Variables
- Parameterized PostgreSQL Queries
- Joi Input Validation
- Authentication Middleware

---

# ⚙️ Environment Variables

Create a `.env` file in the project root.

```env
PORT=5000

DATABASE_URL=

SUPABASE_URL=
SUPABASE_ANON_KEY=

JWT_SECRET=

FRONTEND_URL=http://localhost:5173
```

---

# 📦 Installation

```bash
# Clone the repository
git clone https://github.com/Tarun-Kumar-hub/beverages-erp-backend.git

# Navigate to the project
cd beverages-erp-backend

# Install dependencies
npm install

# Start the development server
npm run dev
```

---

# 📜 Available Scripts

```bash
npm run dev
npm start
```

---

# 🔗 Related Repository

**Frontend Repository**

https://github.com/Tarun-Kumar-hub/beverages-erp-frontend

---

## 👨‍💻 Author

**Tarun Kumar**

- **GitHub:** https://github.com/Tarun-Kumar-hub
- **LinkedIn:** https://www.linkedin.com/in/tarun-kumar-042288144/

---

## ⭐ Support

If you found this project useful, consider giving it a ⭐ on GitHub.
