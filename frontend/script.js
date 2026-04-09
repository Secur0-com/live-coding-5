/**
 * TechNova — Frontend JavaScript
 *
 * ⚠️ MENTOR NOTE — XSS:
 *   Usamos escHtml() para toda interpolación en innerHTML con datos de usuario.
 *   Para contenido de texto puro, usamos textContent directamente.
 *
 * ⚠️ MENTOR NOTE — AUTENTICACIÓN:
 *   El guard de rutas privadas vive en el cliente. El backend DEBE comprobar
 *   la sesión en cada endpoint protegido vía middleware de auth.
 *
 * ⚠️ MENTOR NOTE — IDOR:
 *   Las operaciones de edición/borrado pasan el id del producto.
 *   El backend DEBE verificar que req.session.userId === product.seller_id.
 */

'use strict';

const API = 'http://localhost:3000/api';
const GOOGLE_CLIENT_ID = (window.GOOGLE_CLIENT_ID || 'TU_CLIENT_ID_DE_GOOGLE').trim();

// ─── Estado global ─────────────────────────────────────────────────────────────
let currentUser  = null;
let allProducts  = [];    // todos los productos cargados desde la API
let cart         = [];    // array de { product, qty }

// ─── Init ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
    setupNavButtons();
    await checkSession();
    await loadCatalog();
    setupSearchAndFilter();
    setupNewsletterForm();
    initGoogleSignIn();
});

// ─── Session ───────────────────────────────────────────────────────────────────
async function checkSession() {
    try {
        const data = await apiFetch('/me');
        if (data.user) {
            currentUser = data.user;
            setNavbarMode(true);
        } else {
            setNavbarMode(false);
        }
    } catch {
        setNavbarMode(false);
    }
}

// ─── Navbar ────────────────────────────────────────────────────────────────────
function setNavbarMode(isLoggedIn) {
    const elUsername    = document.getElementById('nav-username');
    const elLogout      = document.getElementById('btn-logout');
    const elLogin       = document.getElementById('btn-login-nav');
    const elSell        = document.getElementById('btn-nav-sell');
    const elMyProducts  = document.getElementById('btn-nav-my-products');
    const elMyOrders    = document.getElementById('btn-nav-my-orders');
    const elMySales     = document.getElementById('btn-nav-my-sales');

    if (isLoggedIn) {
        elUsername.textContent = `👤 ${currentUser.username}`;
        [elUsername, elLogout, elSell, elMyProducts, elMyOrders, elMySales]
            .forEach(el => el && el.classList.remove('hidden'));
        elLogin.classList.add('hidden');
    } else {
        [elUsername, elLogout, elSell, elMyProducts, elMyOrders, elMySales]
            .forEach(el => el && el.classList.add('hidden'));
        elLogin.classList.remove('hidden');
    }
}

function setupNavButtons() {
    document.querySelectorAll('.nav-btn[data-view]').forEach(btn => {
        btn.addEventListener('click', () => {
            const v = btn.dataset.view;

            // Guard de vistas privadas
            if (['sell', 'my-products', 'my-orders', 'my-sales'].includes(v) && !currentUser) {
                showToast('Debes iniciar sesión para acceder.', 'error');
                openAuthModal();
                return;
            }

            showView(v);
            setActiveNav(v);

            if (v === 'my-products') loadMyProducts();
            if (v === 'my-orders')   loadMyOrders();
            if (v === 'my-sales')    loadMySales();
        });
    });

    // Categorías del navbar → aplican filtro directamente
    document.querySelectorAll('.nav-btn[data-category]').forEach(btn => {
        btn.addEventListener('click', () => {
            const cat = btn.dataset.category;
            showView('catalog');
            setActiveNav('catalog');
            document.getElementById('categoryFilter').value = cat;
            applyFilters();
        });
    });

    document.getElementById('btn-logout').addEventListener('click', handleLogout);
}

function showView(name) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const target = document.getElementById(`view-${name}`);
    if (target) target.classList.add('active');
}

function setActiveNav(view) {
    document.querySelectorAll('.nav-btn[data-view]').forEach(b => b.classList.remove('active'));
    const a = document.querySelector(`.nav-btn[data-view="${view}"]`);
    if (a) a.classList.add('active');
}

// ─── Modal Auth ────────────────────────────────────────────────────────────────
function openAuthModal() {
    document.getElementById('modal-auth').classList.remove('hidden');
}

function closeAuthModal(e) {
    if (e && e.target !== document.getElementById('modal-auth')) return;
    document.getElementById('modal-auth').classList.add('hidden');
}

function showAuthTab(tab) {
    const loginForm    = document.getElementById('form-login');
    const registerForm = document.getElementById('form-register');
    const tabLogin     = document.getElementById('tab-login');
    const tabRegister  = document.getElementById('tab-register');

    if (tab === 'login') {
        loginForm.classList.remove('hidden');
        registerForm.classList.add('hidden');
        tabLogin.classList.add('active');
        tabRegister.classList.remove('active');
    } else {
        registerForm.classList.remove('hidden');
        loginForm.classList.add('hidden');
        tabRegister.classList.add('active');
        tabLogin.classList.remove('active');
    }
}

// ─── Auth ──────────────────────────────────────────────────────────────────────
async function handleLogin(e) {
    e.preventDefault();
    const btn        = document.getElementById('btn-login-submit');
    const errorEl    = document.getElementById('login-error');
    const identifier = document.getElementById('login-identifier').value.trim();
    const password   = document.getElementById('login-password').value;

    if (!identifier || !password) {
        return showEl(errorEl, 'Por favor, rellena todos los campos.');
    }

    setLoading(btn, true, 'Entrando...');
    hideEl(errorEl);

    try {
        const data = await apiFetch('/login', {
            method: 'POST',
            body: JSON.stringify({ identifier, password })
        });
        currentUser = data.user;
        document.getElementById('modal-auth').classList.add('hidden');
        setNavbarMode(true);
        await loadCatalog();
        showToast(`¡Bienvenido de vuelta, ${currentUser.username}! ⚡`, 'success');
    } catch (err) {
        showEl(errorEl, err.message || 'Credenciales incorrectas.');
    } finally {
        setLoading(btn, false, 'Entrar');
    }
}

async function handleRegister(e) {
    e.preventDefault();
    const btn      = document.getElementById('btn-register-submit');
    const errorEl  = document.getElementById('register-error');
    const username = document.getElementById('reg-username').value.trim();
    const email    = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-password').value;
    const confirm  = document.getElementById('reg-confirm').value;

    if (!username || !email || !password || !confirm) {
        return showEl(errorEl, 'Rellena todos los campos.');
    }

    const passRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;
    if (!passRegex.test(password)) {
        return showEl(errorEl, 'La contraseña debe tener mínimo 8 caracteres, una mayúscula y un número.');
    }

    if (password !== confirm) {
        return showEl(errorEl, 'Las contraseñas no coinciden.');
    }

    setLoading(btn, true, 'Registrando...');
    hideEl(errorEl);

    try {
        const data = await apiFetch('/register', {
            method: 'POST',
            body: JSON.stringify({ username, email, password })
        });
        currentUser = data.user;
        document.getElementById('modal-auth').classList.add('hidden');
        setNavbarMode(true);
        await loadCatalog();
        showToast(`¡Cuenta creada! Bienvenido, ${username} 🎉`, 'success');
    } catch (err) {
        showEl(errorEl, err.message || 'Error al crear la cuenta.');
    } finally {
        setLoading(btn, false, 'Crear cuenta');
    }
}

async function handleLogout() {
    try { await apiFetch('/logout', { method: 'POST' }); } catch { /* ignorar */ }
    currentUser = null;
    cart = [];
    updateCartBar();
    setNavbarMode(false);
    showView('catalog');
    setActiveNav('catalog');
    await loadCatalog();
    showToast('Sesión cerrada. ¡Hasta pronto!', 'info');
}

// ─── Google Sign-In ───────────────────────────────────────────────────────────────────

/**
 * Inicializa el botón de Google Identity Services.
 * Se llama en DOMContentLoaded; si el SDK aún no cargó ( async defer ),
 * el evento onload de la biblioteca lo llama también.
 */
function initGoogleSignIn() {
    const container = document.getElementById('googleButtonDiv');

    // Si no hay Client ID real, no intentamos inicializar Google (evita 403 en consola)
    if (!GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID === 'TU_CLIENT_ID_DE_GOOGLE') {
        if (container) container.innerHTML = '';
        return;
    }

    // Si el SDK no está disponible todavía, salimos silenciosamente.
    // El script tiene async — se inicializará cuando cargue.
    if (typeof google === 'undefined' || !google.accounts || !google.accounts.id) {
        // Reintentamos cuando el script de Google llame a window.onGoogleLibraryLoad
        window.onGoogleLibraryLoad = initGoogleSignIn;
        return;
    }

    google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleGoogleLogin,
        ux_mode: 'popup',
        cancel_on_tap_outside: true,
    });

    if (container) {
        google.accounts.id.renderButton(container, {
            type: 'standard',
            theme: 'filled_black',   // encaja con el tema oscuro de TechNova
            size: 'large',
            text: 'signin_with',
            shape: 'rectangular',
            width: 360,
        });
    }
}

/**
 * Callback de Google Identity Services.
 * Recibe el JWT firmado por Google (response.credential) y lo
 * envía al backend para verificarlo y crear/recuperar la sesión.
 */
async function handleGoogleLogin(response) {
    if (!GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID === 'TU_CLIENT_ID_DE_GOOGLE') {
        showToast('Configura GOOGLE_CLIENT_ID para usar Google Sign-In.', 'info');
        return;
    }

    const token = response.credential;
    if (!token) {
        showToast('No se pudo obtener el token de Google.', 'error');
        return;
    }

    try {
        const data = await apiFetch('/auth/google', {
            method: 'POST',
            body: JSON.stringify({ token }),
        });

        currentUser = data.user;
        document.getElementById('modal-auth').classList.add('hidden');
        setNavbarMode(true);
        await loadCatalog();
        showToast(`¡Bienvenido, ${currentUser.username}! ⚡`, 'success');
    } catch (err) {
        showToast(err.message || 'Error al autenticarse con Google.', 'error');
    }
}

// ─── Catálogo ──────────────────────────────────────────────────────────────────
async function loadCatalog() {
    const grid    = document.getElementById('catalog-grid');
    const errorEl = document.getElementById('catalog-error');

    grid.innerHTML = '<div class="loading-spinner">Cargando productos...</div>';
    hideEl(errorEl);

    try {
        const data  = await apiFetch('/products');
        allProducts = Array.isArray(data.products) ? data.products
                    : Array.isArray(data)           ? data
                    : [];
        applyFilters();
    } catch (err) {
        showEl(errorEl, `No se pudo cargar el catálogo: ${err.message}`);
        grid.innerHTML = '';
    }
}

// ─── Buscador y Filtros ────────────────────────────────────────────────────────
function setupSearchAndFilter() {
    const searchInput    = document.getElementById('searchInput');
    const categoryFilter = document.getElementById('categoryFilter');
    const searchClear    = document.getElementById('searchClear');

    searchInput.addEventListener('input', () => {
        // Mostrar/ocultar botón de limpiar
        searchClear.classList.toggle('hidden', searchInput.value === '');
        applyFilters();
    });

    categoryFilter.addEventListener('change', applyFilters);

    searchClear.addEventListener('click', () => {
        searchInput.value = '';
        searchClear.classList.add('hidden');
        searchInput.focus();
        applyFilters();
    });
}

function applyFilters() {
    const query    = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
    const category = (document.getElementById('categoryFilter')?.value || '').toLowerCase().trim();

    const filtered = allProducts.filter(p => {
        const matchesQuery = !query
            || (p.nombre || p.name || '').toLowerCase().includes(query)
            || (p.descripcion || p.description || '').toLowerCase().includes(query);

        const matchesCat = !category
            || (p.categoria || p.category || '').toLowerCase() === category;

        return matchesQuery && matchesCat;
    });

    renderCatalog(filtered);
}

function renderCatalog(products) {
    const grid = document.getElementById('catalog-grid');

    if (products.length === 0) {
        const hasFilters = (document.getElementById('searchInput')?.value || '').trim() !== ''
                        || (document.getElementById('categoryFilter')?.value || '') !== '';

        grid.innerHTML = `
            <div class="empty-state">
                <span class="empty-icon">${hasFilters ? '🔍' : '📦'}</span>
                <h3>${hasFilters
                    ? 'No se encontraron productos con esos filtros'
                    : 'Todavía no hay productos'}</h3>
                <p>${hasFilters
                    ? 'Prueba con otros términos o selecciona una categoría diferente.'
                    : 'Sé el primero en publicar un producto en el catálogo.'}</p>
                ${hasFilters
                    ? `<button class="btn-ghost" onclick="clearFilters()">✕ Limpiar filtros</button>`
                    : ''}
            </div>`;
        return;
    }

    grid.innerHTML = products.map((p, index) => renderProductCard(p, index)).join('');
}

function clearFilters() {
    document.getElementById('searchInput').value = '';
    document.getElementById('categoryFilter').value = '';
    document.getElementById('searchClear').classList.add('hidden');
    applyFilters();
}

function renderProductCard(p, index = 0) {
    const id        = p.id;
    const nombre    = escHtml(p.nombre || p.name || 'Producto');
    const desc      = escHtml(p.descripcion || p.description || '');
    const precio    = parseFloat(p.precio || p.price || 0).toFixed(2);
    const vendedor  = escHtml(p.vendedor || p.seller || p.username || 'TechNova');
    const categoria = escHtml(p.categoria || p.category || '');
    const emoji     = getProductEmoji(p.categoria || p.category || '');
    const inCart    = cart.some(c => c.product.id === id);
    const isOwn     = currentUser && (p.user_id || p.seller_id) === currentUser.id;
    // Retraso progresivo: primeras 8 cards escalonadas, las demás animadas juntas
    const delay     = Math.min(index, 7) * 0.1;

    return `
    <article class="product-card" id="product-${id}" style="animation-delay: ${delay}s">
        <div class="product-emoji">${emoji}</div>
        <div class="product-name">${nombre}</div>
        <div class="product-desc">${desc}</div>
        <div class="product-meta">
            <span class="product-price">${precio}€</span>
            <span class="product-seller">por ${vendedor}</span>
        </div>
        ${categoria ? `<span style="font-size:0.75rem;color:var(--text-muted);margin-top:-0.25rem;">${categoria}</span>` : ''}
        <div class="product-actions">
            <button
                class="btn-add-cart ${inCart ? 'in-cart' : ''}"
                id="btn-cart-${id}"
                onclick="toggleCart(${id})"
                ${isOwn ? 'disabled title="No puedes comprar tu propio producto"' : ''}
            >
                ${inCart ? '✔ En el carrito' : '🛒 Añadir al carrito'}
            </button>
            ${isOwn ? `
            <button class="btn-ghost" onclick="openEditModal(${id})" title="Editar">✏️</button>
            <button class="btn-danger" onclick="confirmDelete(${id})" title="Eliminar">🗑️</button>
            ` : ''}
        </div>
    </article>`;
}

function getProductEmoji(categoria) {
    const map = {
        portátiles: '💻', laptops: '💻',
        smartphones: '📱', moviles: '📱',
        audio: '🎧',
        gaming: '🎮',
        tablets: '📟',
        accesorios: '🔌',
        monitores: '🖥️',
        camaras: '📷',
        novedades: '🔥',
        ofertas: '🏷️',
    };
    return map[(categoria || '').toLowerCase()] || '⚡';
}

// ─── Carrito ───────────────────────────────────────────────────────────────────
function toggleCart(productId) {
    if (!currentUser) {
        showToast('Inicia sesión para añadir al carrito.', 'error');
        openAuthModal();
        return;
    }

    const product  = allProducts.find(p => p.id === productId);
    if (!product) return;

    const idx = cart.findIndex(c => c.product.id === productId);
    const btn = document.getElementById(`btn-cart-${productId}`);

    if (idx >= 0) {
        cart.splice(idx, 1);
        if (btn) { btn.classList.remove('in-cart'); btn.textContent = '🛒 Añadir al carrito'; }
        showToast(`"${product.nombre || product.name}" eliminado del carrito.`, 'info');
    } else {
        cart.push({ product, qty: 1 });
        if (btn) { btn.classList.add('in-cart'); btn.textContent = '✔ En el carrito'; }
        showToast(`"${product.nombre || product.name}" añadido al carrito! 🛒`, 'success');
    }

    updateCartBar();
}

function updateCartBar() {
    const bar   = document.getElementById('cart-bar');
    const count = document.getElementById('cart-count');

    if (cart.length === 0) {
        bar.classList.add('hidden');
    } else {
        count.textContent = cart.length;
        bar.classList.remove('hidden');
    }
}

function clearCart() {
    cart = [];
    updateCartBar();
    // Resetear botones de carrito
    document.querySelectorAll('.btn-add-cart.in-cart').forEach(btn => {
        btn.classList.remove('in-cart');
        btn.textContent = '🛒 Añadir al carrito';
    });
    showToast('Carrito vaciado.', 'info');
}

async function checkout() {
    if (!currentUser) {
        showToast('Inicia sesión para completar la compra.', 'error');
        openAuthModal();
        return;
    }

    if (cart.length === 0) return;

    const ids   = cart.map(c => c.product.id);
    const total = cart.reduce((s, c) =>
        s + parseFloat(c.product.precio || c.product.price || 0) * c.qty, 0
    ).toFixed(2);

    try {
        await apiFetch('/orders', {
            method: 'POST',
            body: JSON.stringify({ product_ids: ids })
        });
        const n = cart.length;
        cart = [];
        updateCartBar();
        document.querySelectorAll('.btn-add-cart.in-cart').forEach(btn => {
            btn.classList.remove('in-cart');
            btn.textContent = '🛒 Añadir al carrito';
        });
        showToast(`¡Compra realizada! ${n} producto(s) por ${total}€. ✅`, 'success');
        await loadCatalog();
    } catch (err) {
        showToast(`Error al procesar la compra: ${err.message}`, 'error');
    }
}

// ─── Vender ────────────────────────────────────────────────────────────────────
async function handleSell(e) {
    e.preventDefault();
    if (!currentUser) {
        showToast('Debes iniciar sesión para vender.', 'error');
        openAuthModal();
        return;
    }

    const btn      = document.getElementById('btn-sell-submit');
    const errorEl  = document.getElementById('sell-error');
    const successEl = document.getElementById('sell-success');
    const nombre   = document.getElementById('sell-nombre').value.trim();
    const descripcion = document.getElementById('sell-descripcion').value.trim();
    const precio   = parseFloat(document.getElementById('sell-precio').value);

    if (!nombre || !descripcion || isNaN(precio) || precio <= 0) {
        return showEl(errorEl, 'Por favor, rellena todos los campos correctamente.');
    }

    setLoading(btn, true, 'Publicando...');
    hideEl(errorEl);
    hideEl(successEl);

    try {
        await apiFetch('/products', {
            method: 'POST',
            body: JSON.stringify({ nombre, descripcion, precio })
        });
        document.getElementById('form-sell').reset();
        showEl(successEl, '¡Producto publicado correctamente! ✅');
        setTimeout(() => hideEl(successEl), 4000);
        await loadCatalog();
        showToast(`"${nombre}" publicado en el catálogo 🚀`, 'success');
    } catch (err) {
        showEl(errorEl, err.message || 'Error al publicar el producto.');
    } finally {
        setLoading(btn, false, 'Publicar producto');
    }
}

// ─── Editar Producto (Modal) ───────────────────────────────────────────────────
function openEditModal(productId) {
    const product = allProducts.find(p => p.id === productId);
    if (!product) return;

    document.getElementById('edit-id').value        = productId;
    document.getElementById('edit-nombre').value    = product.nombre || product.name || '';
    document.getElementById('edit-descripcion').value = product.descripcion || product.description || '';
    document.getElementById('edit-precio').value    = product.precio || product.price || '';
    hideEl(document.getElementById('edit-error'));
    document.getElementById('modal-edit').classList.remove('hidden');
}

function closeEditModal(e) {
    if (e && e.target !== document.getElementById('modal-edit')) return;
    document.getElementById('modal-edit').classList.add('hidden');
}

async function handleEdit(e) {
    e.preventDefault();
    const id          = document.getElementById('edit-id').value;
    const errorEl     = document.getElementById('edit-error');
    const nombre      = document.getElementById('edit-nombre').value.trim();
    const descripcion = document.getElementById('edit-descripcion').value.trim();
    const precio      = parseFloat(document.getElementById('edit-precio').value);

    if (!nombre || !descripcion || isNaN(precio) || precio <= 0) {
        return showEl(errorEl, 'Todos los campos son requeridos y el precio debe ser positivo.');
    }

    hideEl(errorEl);

    try {
        await apiFetch(`/products/${id}`, {
            method: 'PUT',
            body: JSON.stringify({ nombre, descripcion, precio })
        });
        document.getElementById('modal-edit').classList.add('hidden');
        await loadCatalog();
        showToast('Producto actualizado correctamente ✅', 'success');
    } catch (err) {
        showEl(errorEl, err.message || 'Error al actualizar el producto.');
    }
}

// ─── Eliminar Producto (con confirmación via Toast, sin confirm()) ─────────────
function confirmDelete(productId) {
    const product = allProducts.find(p => p.id === productId);
    const nombre  = product ? (product.nombre || product.name || 'este producto') : 'este producto';

    // Mostramos un toast de confirmación con botones en lugar de confirm() nativo
    showConfirmToast(
        `¿Eliminar "${nombre}"?`,
        () => deleteProduct(productId)
    );
}

async function deleteProduct(productId) {
    try {
        await apiFetch(`/products/${productId}`, { method: 'DELETE' });
        await loadCatalog();
        showToast('Producto eliminado.', 'success');
    } catch (err) {
        showToast(`Error al eliminar: ${err.message}`, 'error');
    }
}

// ─── Mis Productos ────────────────────────────────────────────────────────────
async function loadMyProducts() {
    if (!currentUser) { showView('catalog'); return; }

    const grid    = document.getElementById('my-products-grid');
    const errorEl = document.getElementById('my-products-error');

    grid.innerHTML = '<div class="loading-spinner">Cargando...</div>';
    hideEl(errorEl);

    try {
        const data     = await apiFetch('/my-products');
        const products = Array.isArray(data.products) ? data.products
                       : Array.isArray(data)          ? data : [];

        if (products.length === 0) {
            grid.innerHTML = `
                <div class="empty-state">
                    <span class="empty-icon">📦</span>
                    <h3>Aún no tienes productos publicados</h3>
                    <p>Ve a la sección "Vender" para publicar tu primer producto.</p>
                </div>`;
            return;
        }

        grid.innerHTML = products.map(p => renderProductCard(p)).join('');
    } catch (err) {
        showEl(errorEl, `Error: ${err.message}`);
        grid.innerHTML = '';
    }
}

// ─── Mis Compras ──────────────────────────────────────────────────────────────
async function loadMyOrders() {
    if (!currentUser) { showView('catalog'); return; }

    const list    = document.getElementById('my-orders-list');
    list.innerHTML = '<div class="loading-spinner">Cargando...</div>';

    try {
        const data   = await apiFetch('/my-orders');
        const orders = Array.isArray(data.orders) ? data.orders
                     : Array.isArray(data)        ? data : [];

        if (orders.length === 0) {
            list.innerHTML = `
                <div class="empty-state">
                    <span class="empty-icon">🧾</span>
                    <h3>Todavía no has realizado ninguna compra</h3>
                    <p>Explora el catálogo y encuentra tu próximo dispositivo.</p>
                </div>`;
            return;
        }

        list.innerHTML = orders.map(o => `
            <div class="order-card">
                <div>
                    <div class="order-product">${escHtml(o.product_name || o.nombre || 'Producto')}</div>
                    <div class="order-meta">Vendido por ${escHtml(o.seller || o.vendedor || '—')}</div>
                </div>
                <div style="text-align:right">
                    <div class="order-price">${parseFloat(o.precio || o.price || 0).toFixed(2)}€</div>
                    <div class="order-date">${formatDate(o.created_at || o.fecha)}</div>
                </div>
            </div>`).join('');
    } catch (err) {
        list.innerHTML = `<div class="empty-state"><span class="empty-icon">⚠️</span><p>${escHtml(err.message)}</p></div>`;
    }
}

// ─── Mis Ventas ───────────────────────────────────────────────────────────────
async function loadMySales() {
    if (!currentUser) { showView('catalog'); return; }

    const list     = document.getElementById('my-sales-list');
    list.innerHTML = '<div class="loading-spinner">Cargando...</div>';

    try {
        const data  = await apiFetch('/my-sales');
        const sales = Array.isArray(data.sales) ? data.sales
                    : Array.isArray(data)        ? data : [];

        if (sales.length === 0) {
            list.innerHTML = `
                <div class="empty-state">
                    <span class="empty-icon">💰</span>
                    <h3>Todavía no tienes ventas registradas</h3>
                    <p>Publica productos y espera a que alguien los compre.</p>
                </div>`;
            return;
        }

        list.innerHTML = sales.map(s => `
            <div class="order-card">
                <div>
                    <div class="order-product">${escHtml(s.product_name || s.nombre || 'Producto')}</div>
                    <div class="order-meta">Comprado por ${escHtml(s.buyer || s.comprador || '—')}</div>
                </div>
                <div style="text-align:right">
                    <div class="order-price">${parseFloat(s.precio || s.price || 0).toFixed(2)}€</div>
                    <div class="order-date">${formatDate(s.created_at || s.fecha)}</div>
                </div>
            </div>`).join('');
    } catch (err) {
        list.innerHTML = `<div class="empty-state"><span class="empty-icon">⚠️</span><p>${escHtml(err.message)}</p></div>`;
    }
}

// ─── Newsletter ────────────────────────────────────────────────────────────────
function setupNewsletterForm() {
    const form = document.getElementById('form-newsletter');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const emailInput = document.getElementById('newsletter-email');
        const email = emailInput.value.trim();

        if (!email) return;

        try {
            // Simulamos suscripción (endpoint opcional en el backend)
            await apiFetch('/newsletter', {
                method: 'POST',
                body: JSON.stringify({ email })
            });
            emailInput.value = '';
            showToast('¡Suscripción confirmada! Bienvenid@ a la resistencia tech ⚡', 'success');
        } catch {
            // Si el endpoint no existe todavía, lo simulamos igualmente
            emailInput.value = '';
            showToast('¡Suscripción confirmada! Bienvenid@ a la resistencia tech ⚡', 'success');
        }
    });
}

// ─── API Fetch ─────────────────────────────────────────────────────────────────
async function apiFetch(path, options = {}) {
    const res = await fetch(`${API}${path}`, {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.message || 'Error del servidor.');
    return data;
}

// ─── Toast System (sin alert() ni confirm()) ───────────────────────────────────
const TOAST_ICONS = { success: '✅', error: '❌', info: 'ℹ️' };

function showToast(msg, type = 'success', duration = 3000) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `
        <span class="toast-icon">${TOAST_ICONS[type] || '💬'}</span>
        <span class="toast-msg">${escHtml(String(msg))}</span>
        <button class="toast-close" onclick="dismissToast(this.parentElement)" aria-label="Cerrar">✕</button>
    `;

    container.appendChild(toast);

    // Auto-dismiss
    const timer = setTimeout(() => dismissToast(toast), duration);
    toast._dismissTimer = timer;
}

function dismissToast(toastEl) {
    if (!toastEl || toastEl._dismissed) return;
    toastEl._dismissed = true;
    clearTimeout(toastEl._dismissTimer);
    toastEl.classList.add('toast-hiding');
    toastEl.addEventListener('transitionend', () => toastEl.remove(), { once: true });
    // Fallback por si transitionend no se dispara
    setTimeout(() => toastEl.remove(), 400);
}

/** Toast de confirmación con botones (reemplaza confirm() nativo) */
function showConfirmToast(msg, onConfirm, duration = 6000) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = 'toast error';
    toast.style.flexWrap = 'wrap';
    toast.style.gap = '0.5rem';
    toast.innerHTML = `
        <span class="toast-icon">⚠️</span>
        <span class="toast-msg" style="flex:1 1 100%">${escHtml(String(msg))}</span>
        <div style="display:flex;gap:0.4rem;margin-top:0.25rem;flex:1 1 100%">
            <button class="btn-danger" style="flex:1;padding:0.35rem 0.5rem;font-size:0.8rem"
                onclick="(function(t){t._confirmed=true;dismissToast(t)})(this.closest('.toast'))">
                Sí, eliminar
            </button>
            <button class="btn-ghost" style="flex:1;padding:0.35rem 0.5rem;font-size:0.8rem"
                onclick="dismissToast(this.closest('.toast'))">
                Cancelar
            </button>
        </div>`;

    container.appendChild(toast);

    const timer = setTimeout(() => dismissToast(toast), duration);
    toast._dismissTimer = timer;

    // Escuchamos cuando se confirme
    const observer = new MutationObserver(() => {
        if (toast._confirmed) {
            observer.disconnect();
            onConfirm();
        }
    });
    observer.observe(toast, { attributes: true, attributeFilter: ['class'] });

    // Alternativa: monitoreo por polling ligero
    const checkInterval = setInterval(() => {
        if (toast._confirmed) {
            clearInterval(checkInterval);
            onConfirm();
        }
        if (!toast.isConnected) {
            clearInterval(checkInterval);
        }
    }, 50);
}

// ─── Utils ─────────────────────────────────────────────────────────────────────
function showEl(el, text) { if (el) { el.textContent = text; el.classList.remove('hidden'); } }
function hideEl(el)       { if (el) el.classList.add('hidden'); }

function setLoading(btn, loading, label) {
    btn.disabled    = loading;
    btn.textContent = loading ? label : (btn.dataset.label || label);
}

function formatDate(dateStr) {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleDateString('es-ES', {
        day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
    });
}

/** Escapa HTML para evitar XSS en innerHTML */
function escHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}