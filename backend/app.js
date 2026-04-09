const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const { OAuth2Client } = require('google-auth-library');

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'TU_CLIENT_ID_DE_GOOGLE';
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

const app = express();
const PORT = 3000;

// ─── 1. Configuración del Servidor ────────────────────────────────────────────
const allowedOrigins = new Set([
    'http://127.0.0.1:5500',
    'http://localhost:5500',
    'http://localhost:8080',
    'http://127.0.0.1:8080',
]);

app.use(cors({
    origin: (origin, callback) => {
        // Allow requests without Origin (curl, Postman, same-origin server calls)
        if (!origin) return callback(null, true);
        if (allowedOrigins.has(origin)) return callback(null, true);
        return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true
}));
app.use(express.json({ limit: '10kb' })); // FIX: limitar tamaño del body para evitar DoS

app.use(session({
    secret: process.env.SESSION_SECRET || 'secreto_por_defecto',
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,  // Mitiga XSS — JS del cliente no puede leer la cookie
        secure: false,   // Cambiar a true con HTTPS en producción
        maxAge: 1000 * 60 * 60 * 24,
        sameSite: 'lax'
    }
}));

// ─── 2. Rate Limiting simple (sin dependencias extra) ─────────────────────────
// FIX: previene fuerza bruta en /login. En producción usar express-rate-limit.
const loginAttempts = new Map(); // ip -> { count, resetAt }

function rateLimitLogin(req, res, next) {
    const ip = req.ip || req.connection.remoteAddress;
    const now = Date.now();
    const window = 15 * 60 * 1000; // 15 minutos
    const maxAttempts = 10;

    const record = loginAttempts.get(ip);

    if (record) {
        if (now < record.resetAt) {
            if (record.count >= maxAttempts) {
                return res.status(429).json({
                    error: 'Demasiados intentos. Espera 15 minutos.'
                });
            }
            record.count++;
        } else {
            loginAttempts.set(ip, { count: 1, resetAt: now + window });
        }
    } else {
        loginAttempts.set(ip, { count: 1, resetAt: now + window });
    }
    next();
}

function resetLoginAttempts(ip) {
    loginAttempts.delete(ip);
}

// ─── 3. Middleware de autenticación ───────────────────────────────────────────
// FIX: middleware reutilizable en lugar de if(!req.session.userId) repetido
function requireAuth(req, res, next) {
    if (!req.session.userId) {
        return res.status(401).json({ error: 'Debes iniciar sesión.' });
    }
    next();
}

// ─── 4. Base de Datos ──────────────────────────────────────────────────────────
const dbPath = '/app/data/technova.sqlite';
const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
}

const db = new Database(dbPath);

// Activar claves foráneas (desactivadas por defecto en SQLite)
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    descripcion TEXT,
    precio REAL NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0,
    vendedor_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(vendedor_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto_id INTEGER NOT NULL,
    comprador_id INTEGER NOT NULL,
    cantidad INTEGER NOT NULL DEFAULT 1,
    fecha DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(producto_id) REFERENCES products(id),
    FOREIGN KEY(comprador_id) REFERENCES users(id)
  );
`);

// Migración: permitir password_hash nulo para usuarios que se registran con Google
try {
    db.exec(`ALTER TABLE users ADD COLUMN google_id TEXT`);
} catch { /* columna ya existe */ }

// Datos iniciales de prueba
const productCount = db.prepare('SELECT COUNT(*) as count FROM products').get().count;
if (productCount === 0) {
    let testUserId;
    const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
    if (userCount === 0) {
        const defaultHash = bcrypt.hashSync('Admin1234', 10);
        const result = db.prepare('INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)').run('technova_admin', 'admin@technova.com', defaultHash);
        testUserId = result.lastInsertRowid;
    } else {
        testUserId = db.prepare('SELECT id FROM users LIMIT 1').get().id;
    }

    const insertProduct = db.prepare('INSERT INTO products (nombre, descripcion, precio, stock, vendedor_id) VALUES (?, ?, ?, ?, ?)');
    const initialProducts = [
        { nombre: 'Razer Blade 15 Advanced', desc: 'Portátil gaming con RTX 3080 y pantalla OLED 4K.', precio: 2499.99, stock: 5 },
        { nombre: 'MacBook Air M2', desc: 'Chip M2 de Apple con 16GB RAM y 512GB SSD.', precio: 1299.00, stock: 8 },
        { nombre: 'Samsung Galaxy S24 Ultra', desc: 'Cámara de 200MP y S-Pen integrado.', precio: 1349.00, stock: 12 },
        { nombre: 'Sony WH-1000XM5', desc: 'Cancelación de ruido líder, batería de 30h.', precio: 349.99, stock: 20 },
        { nombre: 'NVIDIA GeForce RTX 4090', desc: 'La GPU más potente para gaming 4K.', precio: 1899.99, stock: 3 },
        { nombre: 'LG UltraGear 27" 4K', desc: 'Monitor gaming 4K 144Hz con G-Sync.', precio: 699.50, stock: 7 },
        { nombre: 'Logitech MX Master 3S', desc: 'Ratón inalámbrico 8K DPI, clics silenciosos.', precio: 99.99, stock: 15 },
        { nombre: 'iPhone 15 Pro Max', desc: 'Titanio aeroespacial, chip A17 Pro.', precio: 1469.00, stock: 6 },
    ];

    const insertMany = db.transaction((products) => {
        for (const p of products) {
            insertProduct.run(p.nombre, p.desc, p.precio, p.stock, testUserId);
        }
    });
    insertMany(initialProducts);
    console.log('Base de datos inicializada con productos de prueba.');
}

// ─── 5. Validadores ───────────────────────────────────────────────────────────
// FIX: validar longitudes y tipos en el backend; nunca confiar solo en el frontend
function validateRegister(username, email, password) {
    if (!username || !email || !password) return 'Faltan campos obligatorios.';
    if (username.length < 3 || username.length > 50) return 'El usuario debe tener entre 3 y 50 caracteres.';
    if (!/^[a-zA-Z0-9_]+$/.test(username)) return 'El usuario solo puede contener letras, números y guiones bajos.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Email no válido.';
    if (email.length > 100) return 'Email demasiado largo.';
    // FIX: validar contraseña fuerte también en backend
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(password)) {
        return 'La contraseña debe tener al menos 8 caracteres, una mayúscula y un número.';
    }
    return null; // null = sin errores
}

function validateProduct(nombre, descripcion, precio) {
    if (!nombre || nombre.trim().length === 0) return 'El nombre es obligatorio.';
    if (nombre.length > 100) return 'El nombre no puede superar 100 caracteres.';
    if (descripcion && descripcion.length > 1000) return 'La descripción no puede superar 1000 caracteres.';
    const p = parseFloat(precio);
    if (isNaN(p) || p <= 0 || p > 999999) return 'El precio debe ser un número positivo menor a 999.999.';
    return null;
}

// ─── 6. Endpoints de Autenticación ────────────────────────────────────────────

// POST /api/register
app.post('/api/register', async (req, res) => {
    try {
        const { username, email, password } = req.body;

        // FIX: validación completa en backend
        const validationError = validateRegister(username, email, password);
        if (validationError) {
            return res.status(400).json({ error: validationError });
        }

        const existingUser = db.prepare('SELECT id FROM users WHERE username = ? OR email = ?').get(username, email);
        if (existingUser) {
            return res.status(409).json({ error: 'El nombre de usuario o el correo ya están en uso.' });
        }

        const password_hash = await bcrypt.hash(password, 12); // FIX: usar coste 12 en lugar de 10
        const result = db.prepare('INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)').run(username, email, password_hash);
        const newUser = { id: result.lastInsertRowid, username, email };

        // Auto-login tras registro para mantener el contrato esperado por el frontend
        req.session.regenerate((err) => {
            if (err) return res.status(500).json({ error: 'Error al crear la sesión.' });
            req.session.userId = newUser.id;
            res.status(201).json({
                message: 'Usuario registrado correctamente.',
                user: newUser
            });
        });
    } catch (error) {
        console.error('Error en /api/register:', error);
        // FIX: nunca exponer el error interno al cliente
        res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

// POST /api/login  — con rate limiting
app.post('/api/login', rateLimitLogin, async (req, res) => {
    try {
        const { username, identifier, password } = req.body;
        const loginId = (identifier || username || '').trim();

        if (!loginId || !password) {
            return res.status(400).json({ error: 'Faltan campos obligatorios.' });
        }

        // FIX: permitir login tanto por username como por email (como hace el frontend)
        const user = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(loginId, loginId);

        // FIX: mensaje genérico — no revelar si el usuario existe o no
        if (!user) {
            return res.status(401).json({ error: 'Credenciales inválidas.' });
        }

        if (!user.password_hash) {
            return res.status(401).json({ error: 'Esta cuenta usa Google Sign-In. Inicia sesión con Google.' });
        }

        const isValid = await bcrypt.compare(password, user.password_hash);
        if (!isValid) {
            return res.status(401).json({ error: 'Credenciales inválidas.' });
        }

        // FIX: regenerar la sesión tras login para evitar session fixation
        req.session.regenerate((err) => {
            if (err) return res.status(500).json({ error: 'Error al crear la sesión.' });
            req.session.userId = user.id;
            resetLoginAttempts(req.ip);
            // FIX: no devolver el hash ni campos sensibles
            res.json({
                message: 'Inicio de sesión exitoso.',
                user: {
                    id: user.id,
                    username: user.username,
                    email: user.email
                }
            });
        });
    } catch (error) {
        console.error('Error en /api/login:', error);
        res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

// GET /api/me
app.get('/api/me', (req, res) => {
    try {
        if (!req.session.userId) {
            return res.json({ user: null });
        }

        // FIX: SELECT explícito — nunca SELECT * que podría devolver password_hash
        const user = db.prepare('SELECT id, username, email FROM users WHERE id = ?').get(req.session.userId);
        if (!user) {
            req.session.destroy(() => { });
            return res.json({ user: null });
        }
        res.json({ user });
    } catch (error) {
        console.error('Error en /api/me:', error);
        res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

// POST /api/logout
app.post('/api/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) return res.status(500).json({ error: 'No se pudo cerrar la sesión.' });
        res.clearCookie('connect.sid');
        res.json({ message: 'Sesión cerrada correctamente.' });
    });
});

// ─── 7. Endpoints de Productos ────────────────────────────────────────────────

// GET /api/products — público
app.get('/api/products', (req, res) => {
    try {
        // FIX: JOIN para devolver el username del vendedor en lugar de solo el ID
        const products = db.prepare(`
            SELECT p.id, p.nombre, p.descripcion, p.precio, p.stock,
                   p.vendedor_id, u.username AS vendedor, p.created_at
            FROM products p
            LEFT JOIN users u ON p.vendedor_id = u.id
        `).all();
        res.json({ products });
    } catch (error) {
        console.error('Error en GET /api/products:', error);
        res.status(500).json({ error: 'Error al obtener los productos.' });
    }
});

// GET /api/products/mine — privado
app.get('/api/products/mine', requireAuth, (req, res) => {
    try {
        // FIX: filtra por vendedor_id = usuario en sesión — no hay IDOR posible aquí
        const products = db.prepare(`
            SELECT id, nombre, descripcion, precio, stock, created_at
            FROM products WHERE vendedor_id = ?
        `).all(req.session.userId);
        res.json({ products });
    } catch (error) {
        console.error('Error en GET /api/products/mine:', error);
        res.status(500).json({ error: 'Error al obtener tus productos.' });
    }
});

// POST /api/products — privado
app.post('/api/products', requireAuth, (req, res) => {
    try {
        const { nombre, descripcion, precio } = req.body;

        const validationError = validateProduct(nombre, descripcion, precio);
        if (validationError) {
            return res.status(400).json({ error: validationError });
        }

        const result = db.prepare(
            'INSERT INTO products (nombre, descripcion, precio, stock, vendedor_id) VALUES (?, ?, ?, ?, ?)'
        ).run(nombre.trim(), (descripcion || '').trim(), parseFloat(precio), 1, req.session.userId);

        res.status(201).json({ message: 'Producto publicado.', productId: result.lastInsertRowid });
    } catch (error) {
        console.error('Error en POST /api/products:', error);
        res.status(500).json({ error: 'Error al publicar el producto.' });
    }
});

// PUT /api/products/:id — privado
app.put('/api/products/:id', requireAuth, (req, res) => {
    try {
        const productId = parseInt(req.params.id, 10);
        if (isNaN(productId)) return res.status(400).json({ error: 'ID de producto no válido.' });

        const { nombre, descripcion, precio } = req.body;

        const validationError = validateProduct(nombre, descripcion, precio);
        if (validationError) {
            return res.status(400).json({ error: validationError });
        }

        // FIX: AND vendedor_id = ? asegura que solo el dueño puede editar (previene IDOR)
        const result = db.prepare(`
            UPDATE products SET nombre = ?, descripcion = ?, precio = ?
            WHERE id = ? AND vendedor_id = ?
        `).run(nombre.trim(), (descripcion || '').trim(), parseFloat(precio), productId, req.session.userId);

        if (result.changes === 0) {
            // El producto no existe O no pertenece a este usuario — mismo mensaje para ambos casos
            return res.status(404).json({ error: 'Producto no encontrado o no tienes permiso.' });
        }

        res.json({ message: 'Producto actualizado.' });
    } catch (error) {
        console.error('Error en PUT /api/products/:id:', error);
        res.status(500).json({ error: 'Error al actualizar el producto.' });
    }
});

// DELETE /api/products/:id — privado
app.delete('/api/products/:id', requireAuth, (req, res) => {
    try {
        const productId = parseInt(req.params.id, 10);
        if (isNaN(productId)) return res.status(400).json({ error: 'ID de producto no válido.' });

        // FIX: AND vendedor_id = ? previene que un usuario borre productos ajenos (IDOR)
        const result = db.prepare(
            'DELETE FROM products WHERE id = ? AND vendedor_id = ?'
        ).run(productId, req.session.userId);

        if (result.changes === 0) {
            return res.status(404).json({ error: 'Producto no encontrado o no tienes permiso.' });
        }

        res.json({ message: 'Producto eliminado.' });
    } catch (error) {
        console.error('Error en DELETE /api/products/:id:', error);
        res.status(500).json({ error: 'Error al eliminar el producto.' });
    }
});

// ─── 8. Checkout ──────────────────────────────────────────────────────────────

// POST /api/checkout — privado
app.post('/api/checkout', requireAuth, (req, res) => {
    const { cart } = req.body;

    if (!cart || !Array.isArray(cart) || cart.length === 0) {
        return res.status(400).json({ error: 'El carrito está vacío o tiene un formato incorrecto.' });
    }

    // FIX: limitar número de productos en un solo pedido
    if (cart.length > 50) {
        return res.status(400).json({ error: 'El carrito no puede tener más de 50 productos.' });
    }

    const checkoutTransaction = db.transaction((cartItems, buyerId) => {
        for (const item of cartItems) {
            const productId = parseInt(item.productId, 10);
            const cantidad = parseInt(item.cantidad, 10) || 1;

            if (isNaN(productId) || productId <= 0) throw new Error('ID de producto no válido.');
            if (cantidad <= 0 || cantidad > 100) throw new Error('Cantidad no válida.');

            const product = db.prepare('SELECT id, stock, vendedor_id FROM products WHERE id = ?').get(productId);

            if (!product) throw new Error(`El producto con ID ${productId} no existe.`);

            // FIX: un usuario no puede comprarse su propio producto
            if (product.vendedor_id === buyerId) {
                throw new Error('No puedes comprar tus propios productos.');
            }

            if (product.stock < cantidad) {
                throw new Error(`Stock insuficiente (quedan ${product.stock} unidades).`);
            }

            db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(cantidad, productId);
            db.prepare('INSERT INTO sales (producto_id, comprador_id, cantidad) VALUES (?, ?, ?)').run(productId, buyerId, cantidad);
        }
    });

    try {
        checkoutTransaction(cart, req.session.userId);
        res.json({ success: true, message: 'Compra realizada correctamente.' });
    } catch (error) {
        console.error('Error en /api/checkout:', error.message);
        res.status(400).json({ error: error.message });
    }
});

// ─── 9. Mis Compras ───────────────────────────────────────────────────────────

// GET /api/orders/mine — privado
app.get('/api/orders/mine', requireAuth, (req, res) => {
    try {
        // FIX: comprador_id = userId en sesión — cada usuario ve solo sus pedidos
        const orders = db.prepare(`
            SELECT s.id, s.cantidad, s.fecha,
                   p.nombre AS producto_nombre, p.precio AS producto_precio,
                   u.username AS vendedor
            FROM sales s
            JOIN products p ON s.producto_id = p.id
            JOIN users u ON p.vendedor_id = u.id
            WHERE s.comprador_id = ?
            ORDER BY s.fecha DESC
        `).all(req.session.userId);
        res.json({ orders });
    } catch (error) {
        console.error('Error en GET /api/orders/mine:', error);
        res.status(500).json({ error: 'Error al obtener tus compras.' });
    }
});

// ─── 10. Mis Ventas ───────────────────────────────────────────────────────────

// GET /api/sales/mine — privado
app.get('/api/sales/mine', requireAuth, (req, res) => {
    try {
        // FIX: filtra por vendedor_id a través del JOIN con products
        const sales = db.prepare(`
            SELECT s.id, s.cantidad, s.fecha,
                   p.nombre AS producto_nombre, p.precio AS producto_precio,
                   u.username AS comprador
            FROM sales s
            JOIN products p ON s.producto_id = p.id
            JOIN users u ON s.comprador_id = u.id
            WHERE p.vendedor_id = ?
            ORDER BY s.fecha DESC
        `).all(req.session.userId);
        res.json({ sales });
    } catch (error) {
        console.error('Error en GET /api/sales/mine:', error);
        res.status(500).json({ error: 'Error al obtener tus ventas.' });
    }
});

// ─── 11. Sign in with Google ──────────────────────────────────────────────────

// POST /api/auth/google
app.post('/api/auth/google', async (req, res) => {
    try {
        const { token } = req.body;
        if (!token) {
            return res.status(400).json({ error: 'Falta el token de Google.' });
        }

        // Verificar el ID token con Google
        const ticket = await googleClient.verifyIdToken({
            idToken: token,
            audience: GOOGLE_CLIENT_ID,
        });

        const payload = ticket.getPayload();
        const { email, name, sub: googleId } = payload;

        if (!email) {
            return res.status(400).json({ error: 'No se pudo obtener el email de Google.' });
        }

        // Buscar si el usuario ya existe por email
        let user = db.prepare('SELECT id, username, email FROM users WHERE email = ?').get(email);

        if (!user) {
            // Nuevo usuario: generar username a partir del nombre o email
            const baseUsername = (name || email.split('@')[0])
                .replace(/[^a-zA-Z0-9_]/g, '_')
                .substring(0, 40);

            // Asegurar unicidad del username
            let username = baseUsername;
            let suffix = 1;
            while (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
                username = `${baseUsername}_${suffix++}`;
            }

            // Insertar: password_hash nulo porque se autentica con Google
            const result = db.prepare(
                'INSERT INTO users (username, email, password_hash) VALUES (?, ?, NULL)'
            ).run(username, email);

            user = { id: result.lastInsertRowid, username, email };
            console.log(`Nuevo usuario Google registrado: ${email}`);
        }

        // Crear sesión (igual que en /api/login normal)
        req.session.regenerate((err) => {
            if (err) return res.status(500).json({ error: 'Error al crear la sesión.' });
            req.session.userId = user.id;
            res.json({
                message: 'Autenticación con Google correcta.',
                user: { id: user.id, username: user.username, email: user.email }
            });
        });

    } catch (error) {
        console.error('Error en /api/auth/google:', error.message);
        // El token puede ser inválido o expirado
        res.status(401).json({ error: 'Token de Google inválido o expirado.' });
    }
});

// ─── 12. 404 Handler ──────────────────────────────────────────────────────────
// FIX: evitar que Express devuelva stack traces en rutas inexistentes
app.use((req, res) => {
    res.status(404).json({ error: 'Ruta no encontrada.' });
});

// ─── 12. Error Handler Global ─────────────────────────────────────────────────
// FIX: captura errores no controlados sin exponer el stack trace al cliente
app.use((err, req, res, next) => {
    console.error('Error no controlado:', err);
    res.status(500).json({ error: 'Error interno del servidor.' });
});

// ─── Arrancar el Servidor ──────────────────────────────────────────────────────
app.listen(PORT, () => {
    console.log(`TechNova API escuchando en http://localhost:${PORT}`);
});