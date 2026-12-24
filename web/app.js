// ==========================================================================
// MeoLogi - app.js (Quản lý giao diện & Kết nối API Backend C++)
// Tuân thủ toàn bộ yêu cầu trong web/README.md & Không dùng mock data riêng
// ==========================================================================

let CAT_ICONS = {};

// Chuẩn hóa tiếng Việt phục vụ tìm kiếm thông minh không dấu
function removeVietnameseTones(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

class MeoLogiApp {
  constructor() {
    this.apiBase = '';
    this.token = sessionStorage.getItem('meologi_token') || '';
    try {
      this.currentUser = JSON.parse(sessionStorage.getItem('meologi_user') || 'null');
    } catch (e) {
      this.currentUser = null;
    }
    this.currentRole = 'customer';

    // Dữ liệu bộ nhớ khách
    this.allProducts = [];
    this.products = [];
    try {
      this.cart = JSON.parse(localStorage.getItem('meologi_cart') || '[]');
      if (!Array.isArray(this.cart)) this.cart = [];
    } catch (e) {
      this.cart = [];
    }
    this.currentCategory = 'all';
    this.currentSort = 0;
    this.currentSearchKeyword = '';
    this.searchDebounce = null;

    // Dữ liệu quản trị
    this.adminOrders = [];
    this.adminOverdueOrders = [];
    this.showOverdueOnly = false;
    this.adminWarehouses = [];
    this.adminSuppliers = [];
    this.adminRevenues = [];
    this.adminUsers = [];
    this.adminReviews = [];
    this.adminProductKeyword = '';
    this.adminProductSort = '3';
    this.adminSearchDebounce = null;
  }

  // ------------------------------------------------------------------------
  // Khởi tạo ứng dụng & Icon mèo inline
  // ------------------------------------------------------------------------
  async init() {
    this.mountCatIcons();
    this.updateCartBadge();
    this.initCustomSortDropdown();

    // Đóng dropdown tìm kiếm khi click ngoài
    document.addEventListener('click', (e) => {
      const wrap = document.querySelector('.search-wrap');
      if (wrap && !wrap.contains(e.target)) {
        this.closeSearchDropdown();
      }
      const admWrap = document.getElementById('adm-prod-search-input');
      const admSug = document.getElementById('adm-prod-suggestions');
      if (admWrap && admSug && !admWrap.contains(e.target) && !admSug.contains(e.target)) {
        this.closeAdminProdSuggestions();
      }
    });

    // Đóng dropdown tìm kiếm sản phẩm admin khi click ra ngoài
    document.addEventListener('click', (e) => {
      const admWrap = document.querySelector('#adm-pane-products .search-wrap');
      if (admWrap && !admWrap.contains(e.target)) {
        this.closeAdminSearchDropdown();
      }
    });

    // Lắng nghe sự kiện gõ username để kiểm tra trùng qua cây Trie trong thời gian thực
    const usrInput = document.getElementById('usr-username');
    if (usrInput) {
      let debounceTimer = null;
      usrInput.addEventListener('input', () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          this.checkUsernameRealtime(usrInput.value.trim());
        }, 300);
      });
    }

    // Lắng nghe thay đổi địa chỉ giao hàng trong giỏ để cập nhật phí ship & ngày giao dự kiến
    const shipAddrInput = document.getElementById('ship-address');
    if (shipAddrInput) {
      let shipTimer = null;
      shipAddrInput.addEventListener('input', () => {
        clearTimeout(shipTimer);
        shipTimer = setTimeout(() => {
          this.updateCartShippingEstimate();
        }, 350);
      });
    }

    // Kiểm tra phiên đăng nhập đã lưu
    if (this.token && this.currentUser) {
      const ok = await this.verifySession();
      if (ok) {
        if (this.currentUser.role === 'ADMIN') {
          this.switchView('view-admin');
          this.showAdminTab('orders');
        } else {
          this.switchView('view-customer');
          this.showCustTab('store');
        }
        return;
      }
    }

    // Chưa đăng nhập -> vào màn hình đăng nhập
    this.switchView('view-login');
  }

  // Gắn các icon mèo inline (base64 data-URI, tải bất đồng bộ để không chặn khởi tạo App)
  async mountCatIcons() {
    try {
      const mod = await import('./src/catData.js');
      if (mod && mod.CAT_ICONS) CAT_ICONS = mod.CAT_ICONS;
    } catch (e) {
      console.warn('Không tải được catData.js:', e);
    }

    const setImg = (id, src) => {
      const el = document.getElementById(id);
      if (el && src) el.innerHTML = `<img src="${src}" alt="Cat" />`;
    };

    setImg('login-cat-icon', CAT_ICONS.happy);
    setImg('cust-brand-cat', CAT_ICONS.happy);
    setImg('admin-brand-cat', CAT_ICONS.happy);

    setImg('cat-icon-all', CAT_ICONS.paws);
    setImg('cat-icon-thuong', CAT_ICONS.heart);
    setImg('cat-icon-tuoisong', CAT_ICONS.drink);
    setImg('cat-icon-congnghe', CAT_ICONS.sparkle);
    setImg('cat-icon-giadung', CAT_ICONS.loaf);

    setImg('adm-icon-orders', CAT_ICONS.envelope);
    setImg('adm-icon-products', CAT_ICONS.sparkle);
    setImg('adm-icon-warehouse', CAT_ICONS.alert);
    setImg('adm-icon-revenues', CAT_ICONS.thumbsup);
    setImg('adm-icon-users', CAT_ICONS.wave);
    setImg('adm-icon-reviews', CAT_ICONS.look);

    setImg('kpi-icon-revenue', CAT_ICONS.thumbsup);
    setImg('kpi-icon-orders', CAT_ICONS.envelope);
    setImg('kpi-icon-average', CAT_ICONS.sparkle);
    setImg('kpi-icon-days', CAT_ICONS.look);
  }

  // Helper định dạng tiền tệ
  formatCurrency(amount) {
    if (typeof amount !== 'number') amount = Number(amount) || 0;
    return amount.toLocaleString('vi-VN') + ' đ';
  }

  // ------------------------------------------------------------------------
  // Helper: Tạo theme minh họa bé mèo dễ thương & màu sắc theo sản phẩm
  // ------------------------------------------------------------------------
  getProductTheme(p) {
    if (!p) {
      return {
        icon: CAT_ICONS.happy,
        bg: '#FFF8E1',
        border: '#FFE082',
        circleBg: '#FFFFFF',
        badge: '✨'
      };
    }

    const norm = removeVietnameseTones(`${p.tenSP || ''} ${p.danhMuc || ''} ${p.loaiSP || ''}`);

    if (/mi\s|hao hao|pho|bun|chao|mien/.test(norm)) {
      return {
        icon: CAT_ICONS.happy,
        bg: '#FFEFE6',
        border: '#FFD1B3',
        circleBg: '#FFFFFF',
        badge: '🍜'
      };
    }
    if (/gao|jasmine|st25|lua|ngu coc|luong thuc/.test(norm)) {
      return {
        icon: CAT_ICONS.loaf,
        bg: '#FFF9E6',
        border: '#FFE699',
        circleBg: '#FFFFFF',
        badge: '🌾'
      };
    }
    if (/banh|keo|cosy|quy|snack|ngot/.test(norm)) {
      return {
        icon: CAT_ICONS['cat-34-sploot-flat.png'] || CAT_ICONS.happy,
        bg: '#FFFDE7',
        border: '#FFF59D',
        circleBg: '#FFFFFF',
        badge: '🍪'
      };
    }
    if (/tra xanh|tra\s|tea|o long/.test(norm)) {
      return {
        icon: CAT_ICONS.drink,
        bg: '#E8F5E9',
        border: '#C8E6C9',
        circleBg: '#FFFFFF',
        badge: '🍵'
      };
    }
    if (/ca phe|coffee|g7/.test(norm)) {
      return {
        icon: CAT_ICONS.drink,
        bg: '#EFEBE9',
        border: '#D7CCC8',
        circleBg: '#FFFFFF',
        badge: '☕'
      };
    }
    if (/sua chua|yogurt/.test(norm)) {
      return {
        icon: CAT_ICONS.drink,
        bg: '#E0F2F1',
        border: '#B2DFDB',
        circleBg: '#FFFFFF',
        badge: '🥛'
      };
    }
    if (/sua|milk/.test(norm)) {
      return {
        icon: CAT_ICONS.drink,
        bg: '#E1F5FE',
        border: '#B3E5FC',
        circleBg: '#FFFFFF',
        badge: '🥛'
      };
    }
    if (/tuong ot|chin-su|ot\s/.test(norm)) {
      return {
        icon: CAT_ICONS['cat-06-surprise.png'] || CAT_ICONS.alert,
        bg: '#FFEBEE',
        border: '#FFCDD2',
        circleBg: '#FFFFFF',
        badge: '🌶️'
      };
    }
    if (/dau an|neptune|nuoc mam|nam ngu|duong|muoi|hat nem|gia vi/.test(norm)) {
      return {
        icon: CAT_ICONS.sparkle,
        bg: '#FFF3E0',
        border: '#FFE0B2',
        circleBg: '#FFFFFF',
        badge: '🧂'
      };
    }
    if (/ca hoi|muc|tom|cua|hai san|ca\s/.test(norm)) {
      return {
        icon: CAT_ICONS.heart,
        bg: '#E0F7FA',
        border: '#B2EBF2',
        circleBg: '#FFFFFF',
        badge: '🐟'
      };
    }
    if (/thit bo|thit heo|thit nac|ba chi|ga ta|gia cam|thit\s/.test(norm)) {
      return {
        icon: CAT_ICONS.paws,
        bg: '#FCE4EC',
        border: '#F8BBD0',
        circleBg: '#FFFFFF',
        badge: '🥩'
      };
    }
    if (/rau|cai\s|da lat|cu\s|nam\s|dau phu|vissan|thuc pham mat/.test(norm)) {
      return {
        icon: CAT_ICONS['cat-13-sunny.png'] || CAT_ICONS['cat-04-wink.png'] || CAT_ICONS.happy,
        bg: '#E8F8F5',
        border: '#A3E4D7',
        circleBg: '#FFFFFF',
        badge: '🥬'
      };
    }
    if (/chuot|logitech|ban phim|dareu|tai nghe|sony|sac|anker|cong nghe|dien tu|phu kien/.test(norm)) {
      const isAudio = /tai nghe|sony/.test(norm);
      return {
        icon: isAudio ? (CAT_ICONS['cat-37-hypnotized.png'] || CAT_ICONS.thumbsup) : (CAT_ICONS['cat-10-idea.png'] || CAT_ICONS.thumbsup),
        bg: '#EDE7F6',
        border: '#D1C4E9',
        circleBg: '#FFFFFF',
        badge: '⚡'
      };
    }
    if (/noi com|noi chien|am sieu toc|quat|may say|sunhouse|philips|senko|panasonic|gia dung/.test(norm)) {
      return {
        icon: CAT_ICONS.stand,
        bg: '#E3F2FD',
        border: '#BBDEFB',
        circleBg: '#FFFFFF',
        badge: '🏠'
      };
    }

    const palettes = [
      { icon: CAT_ICONS.happy, bg: '#FFF8E1', border: '#FFE082', circleBg: '#FFFFFF', badge: '✨' },
      { icon: CAT_ICONS.sparkle, bg: '#E8F5E9', border: '#C8E6C9', circleBg: '#FFFFFF', badge: '🌟' },
      { icon: CAT_ICONS.heart, bg: '#FCE4EC', border: '#F8BBD0', circleBg: '#FFFFFF', badge: '💖' },
      { icon: CAT_ICONS.drink, bg: '#E0F7FA', border: '#B2EBF2', circleBg: '#FFFFFF', badge: '🍀' },
      { icon: CAT_ICONS.thumbsup, bg: '#EDE7F6', border: '#D1C4E9', circleBg: '#FFFFFF', badge: '👍' },
      { icon: CAT_ICONS.loaf, bg: '#FFF9C4', border: '#FFF176', circleBg: '#FFFFFF', badge: '🥐' },
      { icon: CAT_ICONS.paws, bg: '#FFF3E0', border: '#FFE0B2', circleBg: '#FFFFFF', badge: '🐾' }
    ];
    let hash = 0;
    const str = (p.maSP || '') + (p.tenSP || '');
    for (let i = 0; i < str.length; i++) hash = (hash + str.charCodeAt(i)) % palettes.length;
    return palettes[hash];
  }


  // Chuyển đổi màn hình độc quyền (Exclusive View Switching)
  switchView(viewId) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const target = document.getElementById(viewId);
    if (target) target.classList.add('active');
  }

  // Hiển thị thông báo Toast
  showToast(message, isError = false) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast';
    if (isError) {
      toast.style.borderColor = 'var(--princeton-orange)';
    }
    toast.innerHTML = `
      <div style="width: 24px; height: 24px; flex-shrink: 0;"><img src="${isError ? CAT_ICONS.alert : CAT_ICONS.happy}" style="width:100%;height:100%;object-fit:contain;" /></div>
      <span>${message}</span>
    `;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 4000);
  }

  // ------------------------------------------------------------------------
  // Xác thực & Phiên đăng nhập
  // ------------------------------------------------------------------------
  setRole(role) {
    this.currentRole = role === 'admin' ? 'admin' : 'customer';
    const btnCust = document.getElementById('role-btn-cust');
    const btnAdmin = document.getElementById('role-btn-admin');
    const u = document.getElementById('login-username');
    const p = document.getElementById('login-password');
    const regWrap = document.getElementById('login-register-wrap');
    if (this.currentRole === 'admin') {
      if (btnAdmin) btnAdmin.classList.add('active');
      if (btnCust) btnCust.classList.remove('active');
      if (u) u.placeholder = 'Tên đăng nhập quản trị (vd: admin)...';
      if (p) p.placeholder = 'Mật khẩu quản trị...';
      if (regWrap) regWrap.style.display = 'none';
    } else {
      if (btnCust) btnCust.classList.add('active');
      if (btnAdmin) btnAdmin.classList.remove('active');
      if (u) u.placeholder = 'Tên đăng nhập khách hàng...';
      if (p) p.placeholder = 'Mật khẩu...';
      if (regWrap) regWrap.style.display = 'block';
    }
  }

  async verifySession() {
    try {
      const res = await fetch(`${this.apiBase}/api/me`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.user) {
          this.currentUser = data.user;
          sessionStorage.setItem('meologi_user', JSON.stringify(this.currentUser));
          return true;
        }
      }
    } catch (e) {}
    this.clearSession();
    return false;
  }

  clearSession() {
    this.token = '';
    this.currentUser = null;
    sessionStorage.removeItem('meologi_token');
    sessionStorage.removeItem('meologi_user');
    const nameInput = document.getElementById('ship-name');
    const phoneInput = document.getElementById('ship-phone');
    const addrInput = document.getElementById('ship-address');
    if (nameInput) nameInput.value = '';
    if (phoneInput) phoneInput.value = '';
    if (addrInput) addrInput.value = '';
  }

  async handleLogin(e) {
    e.preventDefault();
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;

    try {
      const res = await fetch(`${this.apiBase}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, role: this.currentRole })
      });
      const data = await res.json();
      if (data.success && data.token) {
        this.token = data.token;
        this.currentUser = data.user;
        sessionStorage.setItem('meologi_token', this.token);
        sessionStorage.setItem('meologi_user', JSON.stringify(this.currentUser));
        this.showToast(`Chào mừng ${data.user.hoTen || data.user.username}!`);

        if (data.user.role === 'ADMIN') {
          this.switchView('view-admin');
          this.showAdminTab('orders');
        } else {
          this.switchView('view-customer');
          this.showCustTab('store');
        }
      } else {
        this.showToast(data.message || 'Đăng nhập thất bại!', true);
      }
    } catch (err) {
      this.showToast('Không thể kết nối đến máy chủ C++.', true);
    }
  }

  async logout() {
    try {
      await fetch(`${this.apiBase}/api/logout`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
    } catch (e) {}
    this.clearSession();
    this.switchView('view-login');
    this.showToast('Đã đăng xuất khỏi hệ thống.');
  }

  openRegisterModal() {
    this.isRegisterMode = true;
    this.usernameExists = false;
    const usr = document.getElementById('usr-id');
    if (usr) usr.value = '';
    document.getElementById('user-form-title').textContent = 'Đăng Ký Tài Khoản Khách Hàng';
    document.getElementById('usr-role').value = 'CUSTOMER';
    document.getElementById('usr-role').disabled = true;
    const usrName = document.getElementById('usr-username');
    if (usrName) {
      usrName.value = '';
      usrName.readOnly = false;
      usrName.style.borderColor = '';
    }
    const feedback = document.getElementById('usr-username-feedback');
    if (feedback) { feedback.style.display = 'none'; feedback.textContent = ''; }
    document.getElementById('usr-password-group').style.display = 'block';
    document.getElementById('usr-password').value = '';
    document.getElementById('usr-password').required = true;
    document.getElementById('usr-hoten').value = '';
    document.getElementById('usr-sdt').value = '';
    document.getElementById('usr-diachi').value = '';
    const submitBtn = document.querySelector('#form-user button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Đăng Ký Tài Khoản';
    this.openModal('modal-user-form');
  }

  // ------------------------------------------------------------------------
  // Khách hàng: Cửa hàng & Tìm kiếm thông minh
  // ------------------------------------------------------------------------
  async showCustTab(tab) {
    const navStore = document.getElementById('cust-nav-store');
    const navOrders = document.getElementById('cust-nav-orders');
    const tabStore = document.getElementById('cust-tab-store');
    const tabOrders = document.getElementById('cust-tab-orders');

    if (tab === 'orders') {
      navOrders.classList.add('btn-primary');
      navOrders.classList.remove('btn-outline');
      navStore.classList.add('btn-outline');
      navStore.classList.remove('btn-primary');
      if (tabStore) tabStore.classList.add('hidden');
      if (tabOrders) tabOrders.classList.remove('hidden');
      await this.loadCustOrders();
    } else {
      navStore.classList.add('btn-primary');
      navStore.classList.remove('btn-outline');
      navOrders.classList.add('btn-outline');
      navOrders.classList.remove('btn-primary');
      if (tabStore) tabStore.classList.remove('hidden');
      if (tabOrders) tabOrders.classList.add('hidden');
      await this.loadProducts();
      this.loadCustomerForecast();
    }
  }

  async loadProducts() {
    try {
      const res = await fetch(`${this.apiBase}/api/products?sort=${this.currentSort}`);
      if (res.ok) {
        const raw = await res.json();
        this.allProducts = (raw || []).map(p => ({
          ...p,
          tenSP: String(p.tenSP || '').normalize('NFC'),
          danhMuc: String(p.danhMuc || '').normalize('NFC')
        }));
        this.applyFilterAndRender();
        const countAll = document.getElementById('count-all-products');
        if (countAll) countAll.textContent = this.allProducts.length;
      }
    } catch (e) {
      console.error('Lỗi nạp sản phẩm:', e);
    }
  }

  filterCategory(category, buttonEl) {
    this.currentCategory = category;
    if (buttonEl) {
      document.querySelectorAll('.cat-pill').forEach(b => b.classList.remove('active'));
      buttonEl.classList.add('active');
    }
    this.applyFilterAndRender();
  }

  handleSortChange(sortVal) {
    this.currentSort = parseInt(sortVal, 10) || 0;
    const label = document.getElementById('sort-custom-label');
    const select = document.getElementById('sort-products-select');
    const menu = document.getElementById('sort-custom-menu');
    if (select && select.value !== String(this.currentSort)) {
      select.value = String(this.currentSort);
    }
    if (menu) {
      menu.querySelectorAll('.custom-dropdown-item').forEach(item => {
        if (item.getAttribute('data-value') === String(this.currentSort)) {
          item.classList.add('active');
          if (label) label.textContent = item.textContent.trim();
        } else {
          item.classList.remove('active');
        }
      });
    }
    this.loadProducts();
  }

  initCustomSortDropdown() {
    const dropdown = document.getElementById('sort-custom-dropdown');
    const btn = document.getElementById('sort-custom-btn');
    const label = document.getElementById('sort-custom-label');
    const menu = document.getElementById('sort-custom-menu');
    const select = document.getElementById('sort-products-select');
    if (!dropdown || !btn || !menu) return;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = dropdown.classList.toggle('open');
      btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });

    menu.querySelectorAll('.custom-dropdown-item').forEach(item => {
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        const val = item.getAttribute('data-value');
        const text = item.textContent.trim();
        if (label) label.textContent = text;
        if (select) select.value = val;
        menu.querySelectorAll('.custom-dropdown-item').forEach(i => i.classList.remove('active'));
        item.classList.add('active');
        dropdown.classList.remove('open');
        btn.setAttribute('aria-expanded', 'false');
        this.handleSortChange(val);
      });
    });

    document.addEventListener('click', (e) => {
      if (!dropdown.contains(e.target)) {
        dropdown.classList.remove('open');
        btn.setAttribute('aria-expanded', 'false');
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && dropdown.classList.contains('open')) {
        dropdown.classList.remove('open');
        btn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  handleSearch(e) {
    const rawVal = e.target.value;
    this.currentSearchKeyword = rawVal.trim();
    const clearBtn = document.getElementById('cust-search-clear');
    if (clearBtn) {
      if (rawVal.length > 0) {
        clearBtn.classList.remove('hidden');
      } else {
        clearBtn.classList.add('hidden');
      }
    }

    // 0ms instant filter trên client-side
    this.applyFilterAndRender();
    this.renderSearchSuggestions();

    // Debounce gọi Backend API
    clearTimeout(this.searchDebounce);
    if (this.currentSearchKeyword.length > 0) {
      this.searchDebounce = setTimeout(() => {
        this.fetchBackendSearch(this.currentSearchKeyword);
      }, 250);
    }
  }

  handleSearchKey(e) {
    if (e.key === 'Enter') {
      this.submitSearch();
    } else if (e.key === 'Escape') {
      this.clearSearch();
    }
  }

  submitSearch() {
    this.closeSearchDropdown();
    this.applyFilterAndRender();
  }

  clearSearch() {
    const input = document.getElementById('cust-search-input');
    if (input) input.value = '';
    const clearBtn = document.getElementById('cust-search-clear');
    if (clearBtn) clearBtn.classList.add('hidden');
    this.currentSearchKeyword = '';
    this.closeSearchDropdown();
    this.applyFilterAndRender();
  }

  selectSuggestion(maSP) {
    this.closeSearchDropdown();
    this.openProductDetail(maSP);
  }

  applyFilterAndRender() {
    let list = this.allProducts;
    if (this.currentSearchKeyword) {
      const normKey = removeVietnameseTones(this.currentSearchKeyword);
      const kws = normKey.split(/\s+/).filter(Boolean);
      list = list.filter(item => {
        const nTen = removeVietnameseTones(item.tenSP || '');
        const nMa = removeVietnameseTones(item.maSP || '');
        const nDm = removeVietnameseTones(item.danhMuc || '');
        const nLoai = removeVietnameseTones(item.loaiSP || '');
        return kws.every(k => nTen.includes(k) || nMa.includes(k) || nDm.includes(k) || nLoai.includes(k));
      });
    } else if (this.currentCategory !== 'all') {
      list = list.filter(p => p.loaiSP === this.currentCategory);
    }

    this.products = list;
    this.renderProductGrid();
  }

  renderSearchSuggestions() {
    const dropdown = document.getElementById('cust-search-dropdown');
    if (!dropdown) return;
    if (!this.currentSearchKeyword) {
      dropdown.style.display = 'none';
      return;
    }
    const normKey = removeVietnameseTones(this.currentSearchKeyword);
    const kws = normKey.split(/\s+/).filter(Boolean);
    const matches = this.allProducts.filter(p => {
      const nTen = removeVietnameseTones(p.tenSP || '');
      const nMa = removeVietnameseTones(p.maSP || '');
      const nDm = removeVietnameseTones(p.danhMuc || '');
      return kws.every(k => nTen.includes(k) || nMa.includes(k) || nDm.includes(k));
    }).slice(0, 6);

    if (matches.length === 0) {
      dropdown.innerHTML = `<div style="padding: 12px; font-size: 13px; text-align: center; color: var(--space-indigo-light);">Không tìm thấy sản phẩm phù hợp.</div>`;
    } else {
      dropdown.innerHTML = matches.map(p => {
        const theme = this.getProductTheme(p);
        return `
        <div class="suggestion-item" onclick="App.selectSuggestion('${p.maSP}')" style="display: flex; align-items: center; gap: 10px; padding: 8px 12px;">
          <div style="width: 34px; height: 34px; border-radius: 50%; background: ${theme.bg}; border: 1px solid ${theme.border}; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
            <img src="${theme.icon}" style="width: 24px; height: 24px; object-fit: contain;" />
          </div>
          <div style="flex: 1;">
            <div style="font-weight: 700; font-size: 13.5px; color: var(--space-indigo);">${p.tenSP}</div>
            <div style="font-size: 11.5px; color: var(--space-indigo-light);">${p.maSP} • ${p.danhMuc} • Tồn: ${p.soLuongTonKho ?? p.soLuongTon ?? 0}</div>
          </div>
          <div style="font-weight: 800; color: var(--princeton-orange); font-size: 13px;">${this.formatCurrency(p.donGia)}</div>
        </div>
        `;
      }).join('');
    }
    dropdown.style.display = 'block';
  }

  closeSearchDropdown() {
    const dropdown = document.getElementById('cust-search-dropdown');
    if (dropdown) dropdown.style.display = 'none';
  }

  async fetchBackendSearch(keyword) {
    try {
      const res = await fetch(`${this.apiBase}/api/products/search?q=${encodeURIComponent(keyword)}`);
      if (res.ok) {
        const backendRes = await res.json();
        if (backendRes && backendRes.length > 0 && this.currentSearchKeyword === keyword) {
          const map = new Map();
          [...this.products, ...backendRes].forEach(p => map.set(p.maSP, p));
          this.products = Array.from(map.values());
          this.renderProductGrid();
        }
      }
    } catch (e) {}
  }

  renderProductGrid() {
    const container = document.getElementById('product-grid');
    if (!container) return;

    if (this.products.length === 0) {
      container.innerHTML = `
        <div class="empty-state glass-panel" style="grid-column: 1 / -1;">
          <div class="empty-cat-img"><img src="${CAT_ICONS.question}" alt="Chưa có sản phẩm" /></div>
          <h4 class="empty-title">Không tìm thấy sản phẩm nào!</h4>
          <p class="empty-sub">Thử nhập từ khóa khác hoặc chuyển danh mục xem sao nhé.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = this.products.map(p => {
      const theme = this.getProductTheme(p);
      const biTieuHuy = !!(p.canTieuHuy || p.daHetHan);
      const hetHang = biTieuHuy || p.soLuongTonKho <= 0;
      const tagText = biTieuHuy
        ? 'Hết hạn / Ngừng bán'
        : (p.soLuongTonKho <= 0 ? 'Hết hàng' : `Tồn: ${p.soLuongTonKho}`);
      const tagStyle = biTieuHuy
        ? 'background: #fee2e2; color: #b91c1c; border: 1px solid #fca5a5;'
        : (p.sapHetHan ? 'background: #fef3c7; color: #b45309; border: 1px solid #fcd34d;' : '');
      return `
      <div class="product-card glass-panel" ${biTieuHuy ? 'style="opacity: 0.78;"' : ''}>
        <div class="product-placeholder" onclick="App.openProductDetail('${p.maSP}')" style="background: ${theme.bg}; border-color: ${theme.border}; cursor: pointer;" title="Xem chi tiết ${p.tenSP}">
          <div class="product-cat-avatar" style="background: ${theme.circleBg};">
            <img src="${theme.icon}" alt="${p.tenSP}" class="cat-product-img" />
            <span class="product-badge-emoji">${theme.badge}</span>
          </div>
          <span class="stock-tag" style="${tagStyle}">${tagText}</span>
        </div>
        <span class="product-cat-name">${p.danhMuc}</span>
        <h3 class="product-title" onclick="App.openProductDetail('${p.maSP}')" style="cursor: pointer;">${p.tenSP}</h3>
        <div class="product-bottom-row">
          <span class="product-price">${this.formatCurrency(p.donGia)}</span>
          <div style="display: flex; gap: 6px;">
            <button type="button" class="btn btn-outline btn-sm" onclick="App.openProductDetail('${p.maSP}')" title="Xem chi tiết đa hình">Chi tiết</button>
            <button type="button" class="btn btn-primary btn-sm" onclick="App.addToCart('${p.maSP}')" ${hetHang ? 'disabled' : ''}>${biTieuHuy ? 'Ngừng bán' : '+ Giỏ'}</button>
          </div>
        </div>
      </div>
      `;
    }).join('');
  }

  // ------------------------------------------------------------------------
  // Giỏ hàng & Thanh toán
  // ------------------------------------------------------------------------
  addToCart(productId) {
    const sp = this.allProducts.find(p => p.maSP === productId);
    if (!sp) return;
    if (sp.canTieuHuy || sp.daHetHan) {
      this.showToast(`Sản phẩm ${sp.tenSP} đã chạm ngưỡng tiêu hủy / hết hạn nên tạm ngừng bán!`, true);
      return;
    }
    if (sp.soLuongTonKho <= 0) {
      this.showToast(`Sản phẩm ${sp.tenSP} hiện đã hết hàng!`, true);
      return;
    }
    const item = this.cart.find(c => c.productId === productId);
    if (item) {
      if (item.quantity + 1 > sp.soLuongTonKho) {
        this.showToast('Kho không đủ hàng để thêm tiếp!', true);
        return;
      }
      item.quantity += 1;
    } else {
      this.cart.push({ productId, quantity: 1 });
    }
    localStorage.setItem('meologi_cart', JSON.stringify(this.cart));
    this.updateCartBadge();
    this.showToast(`Đã thêm ${sp.tenSP} vào giỏ hàng!`);
  }

  updateCartBadge() {
    const badge = document.getElementById('cart-badge');
    const totalQty = this.cart.reduce((sum, item) => sum + item.quantity, 0);
    if (badge) badge.textContent = totalQty;
  }

  openCartModal() {
    if (this.currentUser) {
      const nameInput = document.getElementById('ship-name');
      const phoneInput = document.getElementById('ship-phone');
      const addrInput = document.getElementById('ship-address');
      if (nameInput) nameInput.value = this.currentUser.hoTen || '';
      if (phoneInput) phoneInput.value = this.currentUser.soDienThoai || '';
      if (addrInput) addrInput.value = this.currentUser.diaChi || '';
    }
    this.renderCartModal();
    this.openModal('modal-cart');
  }

  renderCartModal() {
    const container = document.getElementById('cart-items-list');
    const totalEl = document.getElementById('cart-total-amount');
    if (!container) return;

    if (this.cart.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-cat-img"><img src="${CAT_ICONS.sleep}" alt="Giỏ trống" /></div>
          <h4 class="empty-title">Giỏ hàng của bạn đang trống!</h4>
          <p class="empty-sub">Chưa có đơn nào, mèo đang chờ bạn đặt hàng.</p>
        </div>
      `;
      if (totalEl) totalEl.textContent = '0 đ';
      const box = document.getElementById('cart-shipping-estimate');
      if (box) box.style.display = 'none';
      return;
    }

    let total = 0;
    container.innerHTML = this.cart.map(c => {
      const sp = this.allProducts.find(p => p.maSP === c.productId);
      if (!sp) return '';
      const theme = this.getProductTheme(sp);
      const subtotal = sp.donGia * c.quantity;
      total += subtotal;
      return `
        <div style="display: flex; justify-content: space-between; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--jasmine-light);">
          <div style="display: flex; align-items: center; gap: 10px;">
            <div style="width: 36px; height: 36px; border-radius: 50%; background: ${theme.bg}; border: 1px solid ${theme.border}; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
              <img src="${theme.icon}" style="width: 26px; height: 26px; object-fit: contain;" />
            </div>
            <div>
              <div style="font-weight: 700; font-size: 14px;">${sp.tenSP}</div>
              <div style="font-size: 12px; color: var(--space-indigo-light);">${this.formatCurrency(sp.donGia)} x ${c.quantity}</div>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-weight: 800; color: var(--princeton-orange);">${this.formatCurrency(subtotal)}</span>
            <button type="button" class="btn btn-outline btn-sm" onclick="App.removeCartItem('${c.productId}')">✕</button>
          </div>
        </div>
      `;
    }).join('');

    if (totalEl) totalEl.textContent = this.formatCurrency(total);

    if (this.currentUser) {
      const nameInput = document.getElementById('ship-name');
      const phoneInput = document.getElementById('ship-phone');
      const addrInput = document.getElementById('ship-address');
      if (nameInput && !nameInput.value) nameInput.value = this.currentUser.hoTen || '';
      if (phoneInput && !phoneInput.value) phoneInput.value = this.currentUser.soDienThoai || '';
      if (addrInput && !addrInput.value) addrInput.value = this.currentUser.diaChi || '';
    }
    this.updateCartShippingEstimate();
  }

  async updateCartShippingEstimate() {
    const box = document.getElementById('cart-shipping-estimate');
    const subEl = document.getElementById('cart-subtotal-amount');
    const feeEl = document.getElementById('cart-shipping-fee');
    const routeEl = document.getElementById('cart-shipping-route');
    const etaEl = document.getElementById('cart-delivery-eta');
    const totalEl = document.getElementById('cart-total-amount');
    if (!box) return;

    if (!this.cart || this.cart.length === 0) {
      box.style.display = 'none';
      if (totalEl) totalEl.textContent = '0 đ';
      return;
    }

    const address = (document.getElementById('ship-address')?.value || '').trim();
    const items = this.cart.map(c => `${c.productId}:${c.quantity}`).join(',');

    try {
      const res = await fetch(`${this.apiBase}/api/shipping/estimate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, address })
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data.success) return;

      box.style.display = 'block';
      if (subEl) subEl.textContent = this.formatCurrency(data.tienHang || 0);
      if (feeEl) feeEl.textContent = this.formatCurrency(data.phiVanChuyen || 0);
      if (totalEl) totalEl.textContent = this.formatCurrency(data.tongThanhToan || 0);

      if (routeEl && Array.isArray(data.chiTiet) && data.chiTiet.length > 0) {
        if (data.chiTiet.length === 1) {
          const it = data.chiTiet[0];
          routeEl.innerHTML = `📍 Tuyến: <strong>${it.khoXuat}</strong> → <strong>${it.thanhPhoKhach}</strong> (~${it.quangDuongKm} km) • ${it.loaiXe}`;
        } else {
          routeEl.innerHTML = data.chiTiet.map(it =>
            `<div>📍 ${it.maSP}: ${it.khoXuat} → ${it.thanhPhoKhach} (~${it.quangDuongKm} km, ${it.loaiXe}, ${this.formatCurrency(it.phiVanChuyen)})</div>`
          ).join('');
        }
      }
      if (etaEl && data.ngayGiaoDuKien) {
        etaEl.innerHTML = `🚚 Dự kiến giao: <strong>${data.ngayGiaoDuKien}</strong> (${data.nhanThoiGianGiao})`;
      }
    } catch (e) {}
  }

  removeCartItem(productId) {
    this.cart = this.cart.filter(c => c.productId !== productId);
    localStorage.setItem('meologi_cart', JSON.stringify(this.cart));
    this.updateCartBadge();
    this.renderCartModal();
  }

  async handleCheckout(e) {
    e.preventDefault();
    if (this.cart.length === 0) {
      this.showToast('Giỏ hàng trống!', true);
      return;
    }

    const customerName = document.getElementById('ship-name').value;
    const phone = document.getElementById('ship-phone').value;
    const address = document.getElementById('ship-address').value;

    let successCount = 0;
    for (const item of this.cart) {
      try {
        const res = await fetch(`${this.apiBase}/api/orders`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.token}`
          },
          body: JSON.stringify({
            productId: item.productId,
            quantity: item.quantity,
            customerName,
            phone,
            address
          })
        });
        const data = await res.json();
        if (data.success) successCount++;
      } catch (err) {}
    }

    if (successCount > 0) {
      this.cart = [];
      localStorage.removeItem('meologi_cart');
      this.updateCartBadge();
      const nameInput = document.getElementById('ship-name');
      const phoneInput = document.getElementById('ship-phone');
      const addrInput = document.getElementById('ship-address');
      if (nameInput) nameInput.value = '';
      if (phoneInput) phoneInput.value = '';
      if (addrInput) addrInput.value = '';
      this.closeModal('modal-cart');
      this.showToast(`Đã tạo thành công ${successCount} đơn hàng vào hàng đợi!`);
      this.showCustTab('orders');
    } else {
      this.showToast('Đặt hàng thất bại. Vui lòng thử lại!', true);
    }
  }

  // ------------------------------------------------------------------------
  // Khách hàng: Lịch sử & Tra cứu đơn BST
  // ------------------------------------------------------------------------
  async loadCustOrders() {
    try {
      const res = await fetch(`${this.apiBase}/api/orders`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (res.ok) {
        const orders = await res.json();
        const countEl = document.getElementById('cust-orders-count');
        if (countEl) countEl.textContent = orders.length;
        this.renderCustOrders(orders);
      }
    } catch (e) {
      console.error('Lỗi nạp đơn hàng:', e);
    }
  }

  async lookupOrder() {
    const input = document.getElementById('cust-lookup-input');
    const maDH = input ? input.value.trim() : '';
    if (!maDH) {
      this.showToast('Vui lòng nhập mã đơn hàng!', true);
      return;
    }
    try {
      const res = await fetch(`${this.apiBase}/api/orders/lookup?id=${encodeURIComponent(maDH)}`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      const data = await res.json();
      if (data.success && data.order) {
        this.openOrderDetailModal(data.order);
      } else {
        this.showToast(data.message || 'Không tìm thấy đơn hàng trong hệ thống!', true);
      }
    } catch (e) {
      this.showToast('Lỗi tra cứu đơn hàng.', true);
    }
  }

  renderCustOrders(orders) {
    const tbody = document.getElementById('cust-orders-tbody');
    if (!tbody) return;

    if (orders.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="empty-state">
            <div class="empty-cat-img"><img src="${CAT_ICONS.envelope}" alt="Chưa có đơn" /></div>
            <h4 class="empty-title">Chưa có đơn nào, mèo đang chờ bạn đặt hàng!</h4>
            <p class="empty-sub">Hãy vào Cửa hàng để chọn sản phẩm yêu thích nhé.</p>
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = orders.map(o => {
      let statusTag = '';
      let deliveryInfo = '';
      if (o.trangThaiMa === 'CHO_DUYET' || o.trangThaiMa === 'DANG_CHO_HANG') {
        statusTag = `<span class="tag-status tag-pending">${o.trangThai}</span>`;
      } else if (o.trangThaiMa === 'DA_DUYET') {
        statusTag = `<span class="tag-status tag-pending" style="background: var(--jasmine);">${o.trangThai}</span>`;
      } else if (o.trangThaiMa === 'DANG_GIAO') {
        statusTag = `<span class="tag-status tag-shipping">${o.trangThai}</span>`;
        if (o.thoiGianGiaoDuKien) {
          deliveryInfo = `<div style="font-size: 11.5px; color: var(--space-indigo-light); margin-top: 4px; line-height: 1.35;">
            🚚 Dự kiến giao: <strong>${o.thoiGianGiaoDuKien}</strong><br/>
            ⏱ Hạn phản hồi: <strong>${o.hanChotHoanThanh}</strong><br/>
            <span style="color: var(--pearl-aqua-dark); font-size: 11px;">(Tự động hoàn thành sau 3 ngày nếu không khiếu nại)</span>
          </div>`;
        }
      } else if (o.trangThaiMa === 'DA_HOAN_THANH') {
        statusTag = `<span class="tag-status tag-completed">${o.trangThai}</span>`;
      } else {
        statusTag = `<span class="tag-status tag-cancelled">${o.trangThai}</span>`;
      }

      let overdueBadge = '';
      if (o.coKhieuNai) {
        overdueBadge = `<span class="tag-status tag-cancelled">⚠️ Đang khiếu nại</span>`;
      } else if (o.quaHan3Ngay) {
        overdueBadge = `<span class="tag-status tag-overdue">⚠️ Quá hạn 3 ngày</span>`;
      }

      let actionBtns = `<button type="button" class="btn btn-outline btn-sm" onclick="App.openOrderDetailById('${o.maDonHang}')">Chi tiết</button>`;

      if (o.trangThaiMa === 'CHO_DUYET' || o.trangThaiMa === 'DANG_CHO_HANG') {
        actionBtns += ` <button type="button" class="btn btn-outline btn-sm" onclick="App.cancelCustOrder('${o.maDonHang}')" style="color: var(--princeton-orange);">Hủy đơn</button>`;
      } else if (o.trangThaiMa === 'DANG_GIAO') {
        actionBtns += `
          <button type="button" class="btn btn-primary btn-sm" onclick="App.openReviewModal('${o.maDonHang}', 'confirm')">Đã nhận hàng</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="App.openReviewModal('${o.maDonHang}', 'complain')" style="color: var(--princeton-orange);">Báo sự cố</button>
        `;
      } else if (o.trangThaiMa === 'DA_HOAN_THANH') {
        if (!o.danhGia) {
          actionBtns += ` <button type="button" class="btn btn-outline btn-sm" onclick="App.openReviewModal('${o.maDonHang}', 'review')">Đánh giá</button>`;
        }
      }

      return `
        <tr>
          <td><strong>${o.maDonHang}</strong></td>
          <td>${o.ngayDat}</td>
          <td>${o.tenKhachHang}<br/><span style="font-size: 12px; color: var(--space-indigo-light);">${o.diaChi}</span></td>
          <td>
            <strong style="color: var(--princeton-orange);">${this.formatCurrency(o.tongTien)}</strong>
            ${o.phiVanChuyen ? `<br/><span style="font-size: 11px; color: var(--space-indigo-light);">(Ship: ${this.formatCurrency(o.phiVanChuyen)}${o.quangDuongKm ? ` • ~${o.quangDuongKm} km` : ''})</span>` : ''}
          </td>
          <td>${statusTag}${deliveryInfo}</td>
          <td>${overdueBadge}</td>
          <td>${actionBtns}</td>
        </tr>
      `;
    }).join('');
  }

  async cancelCustOrder(maDH) {
    if (!confirm(`Bạn có chắc muốn hủy đơn hàng ${maDH}?`)) return;
    try {
      const res = await fetch(`${this.apiBase}/api/orders/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ orderId: maDH })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.loadCustOrders();
      } else {
        this.showToast(data.message || 'Không thể hủy đơn hàng.', true);
      }
    } catch (e) {
      this.showToast('Lỗi khi hủy đơn hàng.', true);
    }
  }

  // ------------------------------------------------------------------------
  // Đánh giá & Phản hồi đơn hàng
  // ------------------------------------------------------------------------
  openReviewModal(orderId, actionType) {
    document.getElementById('review-order-id').value = orderId;
    document.getElementById('review-action-type').value = actionType;
    const titleEl = document.getElementById('review-modal-title');
    const starGrp = document.getElementById('review-star-group');
    const commentLbl = document.getElementById('review-comment-label');
    const submitBtn = document.getElementById('review-submit-btn');

    if (actionType === 'complain') {
      titleEl.textContent = `Khiếu Nại Sự Cố Đơn Hàng ${orderId}`;
      starGrp.style.display = 'none';
      commentLbl.textContent = 'Mô tả chi tiết sự cố bạn gặp phải:';
      submitBtn.textContent = 'Gửi Khiếu Nại & Giữ Đơn';
    } else if (actionType === 'confirm') {
      titleEl.textContent = `Xác Nhận Đã Nhận Đơn Hàng ${orderId}`;
      starGrp.style.display = 'block';
      commentLbl.textContent = 'Ý kiến nhận xét của bạn:';
      submitBtn.textContent = 'Xác Nhận Hoàn Thành Đơn';
    } else {
      titleEl.textContent = `Đánh Giá Đơn Hàng ${orderId}`;
      starGrp.style.display = 'block';
      commentLbl.textContent = 'Ý kiến đóng góp:';
      submitBtn.textContent = 'Gửi Đánh Giá';
    }

    // Reset về 5 sao mặc định và xóa nội dung cũ
    const defaultStar = document.getElementById('star5');
    if (defaultStar) defaultStar.checked = true;
    const contentInput = document.getElementById('review-content');
    if (contentInput) contentInput.value = '';

    this.openModal('modal-review');
  }

  async submitReview(e) {
    e.preventDefault();
    const orderId = document.getElementById('review-order-id').value;
    const actionType = document.getElementById('review-action-type').value;
    const checkedStar = document.querySelector('input[name="rate"]:checked');
    const soSao = checkedStar ? (parseInt(checkedStar.value, 10) || 5) : 5;
    const noiDung = document.getElementById('review-content').value.trim();

    let endpoint = '/api/orders/confirm';
    if (actionType === 'complain') endpoint = '/api/orders/complain';
    else if (actionType === 'review') endpoint = '/api/orders/review';

    try {
      const res = await fetch(`${this.apiBase}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ orderId, soSao, noiDung })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.closeModal('modal-review');
        this.loadCustOrders();
      } else {
        this.showToast(data.message || 'Thao tác thất bại!', true);
      }
    } catch (err) {
      this.showToast('Lỗi gửi phản hồi.', true);
    }
  }

  // ------------------------------------------------------------------------
  // Quản trị viên (Admin Views)
  // ------------------------------------------------------------------------
  showAdminTab(tab) {
    document.querySelectorAll('.admin-nav-item').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.admin-tab-pane').forEach(p => p.classList.remove('active'));

    const btn = document.getElementById(`adm-nav-${tab}`);
    const pane = document.getElementById(`adm-pane-${tab}`);
    if (btn) btn.classList.add('active');
    if (pane) pane.classList.add('active');

    if (tab === 'orders') this.loadAdminOrders();
    else if (tab === 'products') this.loadAdminProducts();
    else if (tab === 'warehouse') this.loadAdminWarehouse();
    else if (tab === 'revenues') this.loadAdminRevenues();
    else if (tab === 'users') this.loadAdminUsers();
    else if (tab === 'reviews') this.loadAdminReviews();
    else if (tab === 'predictions') this.loadAdminPredictions();
  }

  // Tab 1: Đơn hàng & FIFO
  async loadAdminOrders() {
    try {
      // 1. Hàng đợi FIFO
      const resQueue = await fetch(`${this.apiBase}/api/admin/orders/queue`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (resQueue.ok) {
        const queue = await resQueue.json();
        this.renderAdminQueue(queue);
      }

      // 2. Chờ nhập kho (Pending)
      const resPending = await fetch(`${this.apiBase}/api/admin/orders/pending`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (resPending.ok) {
        const pending = await resPending.json();
        this.renderAdminPending(pending);
      }

      // 3. Đơn quá hạn 3 ngày
      const resOverdue = await fetch(`${this.apiBase}/api/admin/orders/overdue`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (resOverdue.ok) {
        this.adminOverdueOrders = await resOverdue.json();
        this.updateOverdueBanner();
      }

      // 4. Toàn bộ đơn hàng (qua BST)
      const resAll = await fetch(`${this.apiBase}/api/orders`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (resAll.ok) {
        this.adminOrders = await resAll.json();
        this.renderAdminAllOrders(this.showOverdueOnly ? this.adminOverdueOrders : this.adminOrders);
      }
    } catch (e) {
      console.error('Lỗi nạp đơn hàng admin:', e);
    }
  }

  updateOverdueBanner() {
    const banner = document.getElementById('adm-overdue-banner');
    const textEl = document.getElementById('adm-overdue-count-text');
    const btnEl = document.getElementById('btn-adm-overdue-filter');
    if (!banner || !textEl) return;

    if (this.adminOverdueOrders.length > 0) {
      banner.classList.remove('hidden');
      const ids = this.adminOverdueOrders.slice(0, 5).map(o => o.maDonHang).join(', ');
      const more = this.adminOverdueOrders.length > 5 ? ` (+${this.adminOverdueOrders.length - 5} đơn khác)` : '';
      textEl.textContent = `Có ${this.adminOverdueOrders.length} đơn quá hạn giao dự kiến (${ids}${more}).`;
      if (btnEl) {
        btnEl.textContent = this.showOverdueOnly ? 'Xem Tất Cả Đơn Hàng' : 'Chỉ Xem Đơn Quá Hạn';
      }
    } else {
      this.showOverdueOnly = false;
      banner.classList.add('hidden');
    }
  }

  toggleOverdueFilter() {
    this.showOverdueOnly = !this.showOverdueOnly;
    this.updateOverdueBanner();
    this.renderAdminAllOrders(this.showOverdueOnly ? this.adminOverdueOrders : this.adminOrders);
  }

  renderAdminQueue(queue) {
    const tbody = document.getElementById('adm-queue-tbody');
    if (!tbody) return;
    if (queue.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">Hiện không có đơn nào đang chờ duyệt.</td></tr>`;
      return;
    }
    tbody.innerHTML = queue.map((o, idx) => `
      <tr>
        <td><strong>#${idx + 1} - ${o.maDonHang}</strong></td>
        <td>${o.ngayDat}</td>
        <td>${o.tenKhachHang} (${o.sdt})</td>
        <td>${o.diaChi}</td>
        <td><strong style="color: var(--princeton-orange);">${this.formatCurrency(o.tongTien)}</strong></td>
        <td><span class="tag-status tag-pending">${o.trangThai}</span></td>
        <td>
          <button type="button" class="btn btn-outline btn-sm" onclick="App.openOrderDetailById('${o.maDonHang}')">Chi tiết</button>
          <button type="button" class="btn btn-danger btn-sm" onclick="App.adminCancelOrder('${o.maDonHang}')">Hủy</button>
        </td>
      </tr>
    `).join('');
  }

  renderAdminPending(pending) {
    const tbody = document.getElementById('adm-pending-tbody');
    if (!tbody) return;
    if (pending.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Không có đơn nào bị treo do thiếu kho.</td></tr>`;
      return;
    }
    tbody.innerHTML = pending.map(o => `
      <tr>
        <td><strong>${o.maDonHang}</strong></td>
        <td>${o.tenKhachHang}</td>
        <td><strong style="color: var(--princeton-orange);">${this.formatCurrency(o.tongTien)}</strong></td>
        <td><span class="tag-status tag-pending">${o.trangThai}</span></td>
        <td><em>Đang chờ nhập thêm hàng vào kho</em></td>
        <td>
          <button type="button" class="btn btn-outline btn-sm" onclick="App.openOrderDetailById('${o.maDonHang}')">Chi tiết</button>
          <button type="button" class="btn btn-danger btn-sm" onclick="App.adminCancelOrder('${o.maDonHang}')">Hủy</button>
        </td>
      </tr>
    `).join('');
  }

  renderAdminAllOrders(orders) {
    const tbody = document.getElementById('adm-all-orders-tbody');
    if (!tbody) return;
    if (orders.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">Không có dữ liệu đơn hàng.</td></tr>`;
      return;
    }
    tbody.innerHTML = orders.map(o => {
      let statusTag = `<span class="tag-status tag-completed">${o.trangThai}</span>`;
      if (o.trangThaiMa === 'CHO_DUYET' || o.trangThaiMa === 'DANG_CHO_HANG') statusTag = `<span class="tag-status tag-pending">${o.trangThai}</span>`;
      else if (o.trangThaiMa === 'DA_DUYET') statusTag = `<span class="tag-status tag-pending" style="background: var(--jasmine);">${o.trangThai}</span>`;
      else if (o.trangThaiMa === 'DANG_GIAO') {
        statusTag = `<span class="tag-status tag-shipping">${o.trangThai}</span>`;
        if (o.thoiGianGiaoDuKien) {
          statusTag += `<br/><span style="font-size: 11px; color: var(--space-indigo-light);">Dự kiến: ${o.thoiGianGiaoDuKien}</span>`;
        }
      }
      else if (o.trangThaiMa === 'DA_HUY') statusTag = `<span class="tag-status tag-cancelled">${o.trangThai}</span>`;

      const overdueBadge = o.quaHan3Ngay ? `<span class="tag-status tag-overdue">⚠️ Quá hạn 3 ngày</span>` : '';
      const complainBadge = o.coKhieuNai
        ? (o.trangThaiMa === 'DANG_GIAO'
            ? `<span class="tag-status tag-cancelled">Có khiếu nại</span>`
            : `<span class="tag-status" style="background: var(--floral-white-dark); color: var(--space-indigo-light); border: 1px solid var(--jasmine);">Đã có phản ánh</span>`)
        : '';

      let shipBtn = '';
      if (o.trangThaiMa === 'DA_DUYET') {
        shipBtn = `<button type="button" class="btn btn-primary btn-sm" onclick="App.shipOrder('${o.maDonHang}')">Giao hàng</button>`;
      }
      let cancelBtn = '';
      if (o.trangThaiMa === 'CHO_DUYET' || o.trangThaiMa === 'DANG_CHO_HANG') {
        cancelBtn = `<button type="button" class="btn btn-danger btn-sm" onclick="App.adminCancelOrder('${o.maDonHang}')">Hủy</button>`;
      }
      let complaintBtns = '';
      if (o.coKhieuNai && o.trangThaiMa === 'DANG_GIAO') {
        complaintBtns = `
          <button type="button" class="btn btn-primary btn-sm" onclick="App.resolveComplaint('${o.maDonHang}', 'reship')" title="Giao lại đơn & gia hạn 3 ngày">Giao lại</button>
          <button type="button" class="btn btn-danger btn-sm" onclick="App.resolveComplaint('${o.maDonHang}', 'refund_cancel')" title="Hủy đơn, hoàn tiền & hoàn kho thông minh">Hủy & Hoàn tiền</button>
        `;
      }

      return `
        <tr>
          <td><strong>${o.maDonHang}</strong></td>
          <td>${o.ngayDat}</td>
          <td>${o.tenKhachHang}</td>
          <td>
            <strong style="color: var(--princeton-orange);">${this.formatCurrency(o.tongTien)}</strong>
            ${o.phiVanChuyen ? `<br/><span style="font-size: 11px; color: var(--space-indigo-light);">(Ship: ${this.formatCurrency(o.phiVanChuyen)}${o.quangDuongKm ? ` • ~${o.quangDuongKm} km` : ''})</span>` : ''}
          </td>
          <td>${statusTag}</td>
          <td>
            <div style="display: flex; flex-wrap: wrap; gap: 6px; align-items: center;">
              ${overdueBadge}${complainBadge}
            </div>
          </td>
          <td>
            <div style="display: flex; flex-wrap: wrap; gap: 6px; align-items: center;">
              <button type="button" class="btn btn-outline btn-sm" style="white-space: nowrap;" onclick="App.openOrderDetailById('${o.maDonHang}')">Xem</button>
              ${shipBtn}
              ${cancelBtn}
              ${complaintBtns}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  async resolveComplaint(orderId, action) {
    const label = action === 'reship'
      ? `Xác nhận GIAO LẠI đơn hàng ${orderId} và gia hạn mốc xác nhận 3 ngày mới?`
      : `Xác nhận HỦY ĐƠN & HOÀN TIỀN cho đơn ${orderId}?\n(Không ghi nhận doanh thu; sản phẩm còn hạn sử dụng sẽ được hoàn lại kho và tiếp tục theo dõi hạn dùng, chỉ không hoàn kho sản phẩm đã chạm ngưỡng tiêu hủy/hết hạn.)`;
    if (!confirm(label)) return;
    const note = prompt('Ghi chú xử lý khiếu nại của Admin (có thể để trống):', '') ?? '';
    try {
      const res = await fetch(`${this.apiBase}/api/admin/orders/resolve-complaint`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ orderId, action, note })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.loadAdminOrders();
        this.loadAdminReviews();
        this.loadAdminProducts();
        this.loadAdminWarehouse();
      } else {
        this.showToast(data.message || 'Không thể xử lý khiếu nại.', true);
      }
    } catch (e) {
      this.showToast('Lỗi kết nối khi xử lý khiếu nại.', true);
    }
  }

  async adminCancelOrder(orderId) {
    if (!confirm(`Bạn có chắc muốn hủy đơn hàng ${orderId}?`)) return;
    try {
      const res = await fetch(`${this.apiBase}/api/admin/orders/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ orderId })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.loadAdminOrders();
      } else {
        this.showToast(data.message || 'Không thể hủy đơn hàng.', true);
      }
    } catch (e) {
      this.showToast('Lỗi khi hủy đơn hàng.', true);
    }
  }

  async approveNextOrder() {
    try {
      const res = await fetch(`${this.apiBase}/api/admin/orders/approve`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.loadAdminOrders();
      } else {
        this.showToast(data.message || 'Không thể duyệt đơn tiếp theo.', true);
      }
    } catch (e) {
      this.showToast('Lỗi khi duyệt đơn hàng.', true);
    }
  }

  async shipOrder(orderId) {
    try {
      const res = await fetch(`${this.apiBase}/api/admin/orders/ship`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ orderId })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.loadAdminOrders();
      } else {
        this.showToast(data.message || 'Chuyển giao hàng thất bại.', true);
      }
    } catch (e) {
      this.showToast('Lỗi khi chuyển giao hàng.', true);
    }
  }

  adminLookupOrder() {
    const q = (document.getElementById('adm-order-search').value || '').trim().toUpperCase();
    if (!q) {
      this.renderAdminAllOrders(this.adminOrders);
      return;
    }
    const filtered = this.adminOrders.filter(o => o.maDonHang.includes(q) || o.tenKhachHang.toUpperCase().includes(q));
    this.renderAdminAllOrders(filtered);
  }

  // Tab 2: Quản lý sản phẩm (CRUD, Tìm kiếm Trie Autocomplete & QuickSort Tồn kho)
  handleAdminProdSearch(e) {
    const rawVal = e.target.value;
    this.adminProductKeyword = rawVal.trim();
    const clearBtn = document.getElementById('adm-prod-search-clear');
    if (clearBtn) {
      if (rawVal.length > 0) clearBtn.classList.remove('hidden');
      else clearBtn.classList.add('hidden');
    }

    this.renderAdminProdSuggestions();

    clearTimeout(this.adminSearchDebounce);
    this.adminSearchDebounce = setTimeout(() => {
      this.loadAdminProducts();
    }, 250);
  }

  handleAdminProdSearchKey(e) {
    if (e.key === 'Enter') {
      this.closeAdminProdSuggestions();
      this.loadAdminProducts();
    } else if (e.key === 'Escape') {
      this.clearAdminProdSearch();
    }
  }

  clearAdminProdSearch() {
    const input = document.getElementById('adm-prod-search-input');
    if (input) input.value = '';
    const clearBtn = document.getElementById('adm-prod-search-clear');
    if (clearBtn) clearBtn.classList.add('hidden');
    this.adminProductKeyword = '';
    this.closeAdminProdSuggestions();
    this.loadAdminProducts();
  }

  handleAdminProdSort(sortVal) {
    this.adminProductSort = sortVal;
    this.loadAdminProducts();
  }

  closeAdminProdSuggestions() {
    const dropdown = document.getElementById('adm-prod-suggestions');
    if (dropdown) dropdown.style.display = 'none';
  }

  renderAdminProdSuggestions() {
    const dropdown = document.getElementById('adm-prod-suggestions');
    if (!dropdown) return;
    if (!this.adminProductKeyword) {
      dropdown.style.display = 'none';
      return;
    }
    const normKey = removeVietnameseTones(this.adminProductKeyword);
    const kws = normKey.split(/\s+/).filter(Boolean);
    const pool = (this.allProducts && this.allProducts.length > 0) ? this.allProducts : (this.products || []);
    const matches = pool.filter(p => {
      const nTen = removeVietnameseTones(p.tenSP || '');
      const nMa = removeVietnameseTones(p.maSP || '');
      const nDm = removeVietnameseTones(p.danhMuc || '');
      return kws.every(k => nTen.includes(k) || nMa.includes(k) || nDm.includes(k));
    }).slice(0, 6);

    if (matches.length === 0) {
      dropdown.innerHTML = `<div style="padding: 10px 14px; font-size: 13px; text-align: center; color: var(--space-indigo-light);">Không tìm thấy sản phẩm phù hợp.</div>`;
    } else {
      dropdown.innerHTML = matches.map(p => `
        <div class="suggestion-item" onclick="App.selectAdminProdSuggestion('${p.maSP}')" style="display: flex; align-items: center; justify-content: space-between; padding: 8px 14px; cursor: pointer; border-bottom: 1px solid rgba(75, 46, 131, 0.06); transition: background 0.15s ease;" onmouseover="this.style.background='rgba(75, 46, 131, 0.05)'" onmouseout="this.style.background='transparent'">
          <div>
            <span style="font-weight: 700; color: var(--space-indigo); font-size: 13.5px;">${p.tenSP}</span>
            <span style="font-size: 12px; color: var(--space-indigo-light); margin-left: 6px;">(${p.maSP} - ${p.danhMuc})</span>
          </div>
          <div>
            <span class="stock-tag" style="position: static; font-size: 11px; padding: 2px 8px;">Tồn: ${p.soLuongTonKho ?? p.soLuongTon ?? 0}</span>
          </div>
        </div>
      `).join('');
    }
    dropdown.style.display = 'block';
  }

  selectAdminProdSuggestion(maSP) {
    const input = document.getElementById('adm-prod-search-input');
    if (input) input.value = maSP;
    this.adminProductKeyword = maSP;
    this.closeAdminProdSuggestions();
    this.loadAdminProducts();
  }

  async loadAdminProducts() {
    try {
      const q = encodeURIComponent(this.adminProductKeyword || '');
      const sort = encodeURIComponent(this.adminProductSort ?? '3');
      const res = await fetch(`${this.apiBase}/api/admin/products?q=${q}&sort=${sort}`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (res.ok) {
        this.adminProductsList = await res.json();
        this.renderAdminProducts(this.adminProductsList);
      }
    } catch (e) {
      console.error('Lỗi nạp sản phẩm admin:', e);
    }
  }

  renderAdminProducts(prods) {
    const tbody = document.getElementById('adm-products-tbody');
    if (!tbody) return;
    if (!prods || prods.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 28px; color: var(--space-indigo-light); font-style: italic;">Không tìm thấy sản phẩm nào phù hợp với bộ lọc tìm kiếm.</td></tr>`;
      return;
    }
    tbody.innerHTML = prods.map(p => `
      <tr>
        <td><strong>${p.maSP}</strong></td>
        <td>${p.tenSP}</td>
        <td>${p.danhMuc}</td>
        <td><strong style="color: var(--princeton-orange);">${this.formatCurrency(p.donGia)}</strong></td>
        <td><span class="stock-tag" style="position: static;">${p.soLuongTonKho ?? p.soLuongTon ?? 0}</span></td>
        <td><span class="tag-status tag-pending">${p.loaiSP}</span></td>
        <td>${p.maNCC}</td>
        <td>
          <div style="display: flex; flex-direction: column; gap: 6px; width: 112px;">
            <button type="button" class="btn btn-outline btn-sm" style="width: 100%; justify-content: center;" onclick="App.openEditProductModal('${p.maSP}')">Sửa</button>
            <button type="button" class="btn btn-outline btn-sm" style="width: 100%; justify-content: center;" onclick="App.openStockModal('${p.maSP}', '${p.tenSP}')">+ Nhập Kho</button>
            <button type="button" class="btn btn-outline btn-sm" style="width: 100%; justify-content: center; color: var(--princeton-orange);" onclick="App.deleteProduct('${p.maSP}')">Xóa</button>
          </div>
        </td>
      </tr>
    `).join('');
  }

  handleAdminProductSearch(e) {
    const rawVal = e.target.value;
    const val = rawVal.trim();
    const clearBtn = document.getElementById('adm-prod-search-clear');
    if (clearBtn) {
      if (rawVal.length > 0) clearBtn.classList.remove('hidden');
      else clearBtn.classList.add('hidden');
    }

    clearTimeout(this.admSearchDebounce);
    if (!val) {
      this.closeAdminSearchDropdown();
      this.loadAdminProducts(null, '');
      return;
    }

    this.admSearchDebounce = setTimeout(async () => {
      try {
        const res = await fetch(`${this.apiBase}/api/products/autocomplete?q=${encodeURIComponent(val)}`);
        if (res.ok) {
          const suggestions = await res.json();
          this.renderAdminSearchSuggestions(suggestions);
        }
      } catch (err) {
        console.warn('Lỗi gợi ý tìm kiếm Trie admin:', err);
      }
    }, 200);
  }

  renderAdminSearchSuggestions(matches) {
    const dropdown = document.getElementById('adm-prod-search-dropdown');
    if (!dropdown) return;
    if (!matches || matches.length === 0) {
      dropdown.innerHTML = `<div style="padding: 10px 14px; font-size: 13px; text-align: center; color: var(--space-indigo-light);">Không tìm thấy sản phẩm gợi ý từ cây Trie.</div>`;
    } else {
      dropdown.innerHTML = matches.map(p => {
        const ton = p.soLuongTonKho ?? p.soLuongTon ?? 0;
        const tonColor = ton <= 0 ? '#dc2626' : (ton <= 10 ? '#d97706' : '#10b981');
        return `
        <div class="suggestion-item" onclick="App.selectAdminProductSuggestion('${p.maSP}', '${p.tenSP}')" style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; cursor: pointer; border-bottom: 1px solid rgba(0,0,0,0.05); transition: background 0.15s ease;">
          <div>
            <span style="font-weight: 800; color: var(--princeton-orange); margin-right: 6px;">[${p.maSP}]</span>
            <span style="font-weight: 600; color: var(--space-indigo);">${p.tenSP}</span>
            <span style="font-size: 12px; color: var(--space-indigo-light); margin-left: 8px;">(${p.danhMuc})</span>
          </div>
          <div style="font-size: 12.5px; font-weight: 700; color: ${tonColor};">
            Tồn: ${ton}
          </div>
        </div>
        `;
      }).join('');
    }
    dropdown.style.display = 'block';
  }

  closeAdminSearchDropdown() {
    const dropdown = document.getElementById('adm-prod-search-dropdown');
    if (dropdown) dropdown.style.display = 'none';
  }

  selectAdminProductSuggestion(maSP, tenSP) {
    const input = document.getElementById('adm-prod-search-input');
    if (input) input.value = maSP;
    this.closeAdminSearchDropdown();
    this.loadAdminProducts(null, maSP);
  }

  submitAdminProductSearch() {
    const input = document.getElementById('adm-prod-search-input');
    const val = input ? input.value.trim() : '';
    this.closeAdminSearchDropdown();
    this.loadAdminProducts(null, val);
  }

  clearAdminProductSearch() {
    const input = document.getElementById('adm-prod-search-input');
    if (input) input.value = '';
    const clearBtn = document.getElementById('adm-prod-search-clear');
    if (clearBtn) clearBtn.classList.add('hidden');
    this.closeAdminSearchDropdown();
    this.loadAdminProducts(null, '');
  }

  handleAdminProductSort(val) {
    const sortType = parseInt(val, 10) || 0;
    this.loadAdminProducts(sortType, null);
  }

  openAddProductModal() {
    document.getElementById('product-form-title').textContent = 'Thêm Sản Phẩm Mới';
    document.getElementById('prod-is-edit').value = '0';
    document.getElementById('prod-ma').readOnly = false;
    document.getElementById('prod-ma').value = '';
    document.getElementById('prod-ten').value = '';
    document.getElementById('prod-dm').value = '';
    document.getElementById('prod-gia').value = '';
    document.getElementById('prod-ton').value = '';
    this.populateSupplierSelect('prod-ncc');
    this.handleProductTypeChange(document.getElementById('prod-loai').value);
    this.openModal('modal-product-form');
  }

  openEditProductModal(maSP) {
    const sp = this.allProducts.find(p => p.maSP === maSP);
    if (!sp) return;
    document.getElementById('product-form-title').textContent = `Sửa Sản Phẩm ${maSP}`;
    document.getElementById('prod-is-edit').value = '1';
    document.getElementById('prod-loai').value = sp.loaiSP;
    document.getElementById('prod-loai').disabled = true;
    document.getElementById('prod-ma').value = sp.maSP;
    document.getElementById('prod-ma').readOnly = true;
    document.getElementById('prod-ten').value = sp.tenSP;
    document.getElementById('prod-dm').value = sp.danhMuc;
    document.getElementById('prod-gia').value = sp.donGia;
    document.getElementById('prod-ton').value = sp.soLuongTonKho;
    this.populateSupplierSelect('prod-ncc', sp.maNCC);
    this.handleProductTypeChange(sp.loaiSP, sp);
    this.openModal('modal-product-form');
  }

  handleProductTypeChange(type, sp = {}) {
    const container = document.getElementById('prod-poly-fields');
    if (!container) return;
    if (type === 'THUONG') {
      container.innerHTML = `
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
          <div class="form-group">
            <label class="form-label">Hạn dùng (số ngày):</label>
            <input type="number" id="prod-hsd" class="form-input" value="${sp.hanSuDung || 180}" />
          </div>
          <div class="form-group">
            <label class="form-label">Quy cách đóng gói:</label>
            <input type="text" id="prod-quycach" class="form-input" value="${sp.quyCachDongGoi || 'Gói'}" />
          </div>
        </div>
      `;
    } else if (type === 'TUOI_SONG') {
      container.innerHTML = `
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
          <div class="form-group">
            <label class="form-label">Hạn dùng (ngày):</label>
            <input type="number" id="prod-hsd" class="form-input" value="${sp.hanSuDung || 5}" />
          </div>
          <div class="form-group">
            <label class="form-label">Nhiệt độ bảo quản (°C):</label>
            <input type="number" step="0.5" id="prod-nhietdo" class="form-input" value="${sp.nhietDoBaoQuan !== undefined ? sp.nhietDoBaoQuan : 2.0}" />
          </div>
        </div>
      `;
    } else if (type === 'CONG_NGHE') {
      container.innerHTML = `
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
          <div class="form-group">
            <label class="form-label">Bảo hành (tháng):</label>
            <input type="number" id="prod-baohanh" class="form-input" value="${sp.thoiGianBaoHanh || 12}" />
          </div>
          <div class="form-group">
            <label class="form-label">Cần bảo quản cẩn thận:</label>
            <select id="prod-canbq" class="form-select">
              <option value="true" ${sp.canBaoQuanCanThan ? 'selected' : ''}>Có</option>
              <option value="false" ${!sp.canBaoQuanCanThan ? 'selected' : ''}>Không</option>
            </select>
          </div>
        </div>
      `;
    } else {
      container.innerHTML = `
        <div class="form-group">
          <label class="form-label">Chất liệu chế tạo:</label>
          <input type="text" id="prod-chatlieu" class="form-input" value="${sp.chatLieu || 'Inox / Hợp kim'}" />
        </div>
      `;
    }
  }

  async saveProduct(e) {
    e.preventDefault();
    const isEdit = document.getElementById('prod-is-edit').value === '1';
    const loaiSP = document.getElementById('prod-loai').value;
    const maSP = document.getElementById('prod-ma').value.trim();
    const tenSP = document.getElementById('prod-ten').value.trim();
    const danhMuc = document.getElementById('prod-dm').value.trim();
    const donGia = document.getElementById('prod-gia').value;
    const soLuongTonKho = document.getElementById('prod-ton').value;
    const maNCC = document.getElementById('prod-ncc').value;

    const payload = { loaiSP, maSP, tenSP, danhMuc, donGia, soLuongTonKho, maNCC };
    if (loaiSP === 'THUONG' || loaiSP === 'TUOI_SONG') {
      const hsd = document.getElementById('prod-hsd');
      if (hsd) payload.hanSuDung = hsd.value;
      const qc = document.getElementById('prod-quycach');
      if (qc) payload.quyCach = qc.value;
      const nd = document.getElementById('prod-nhietdo');
      if (nd) payload.nhietDo = nd.value;
    } else if (loaiSP === 'CONG_NGHE') {
      const bh = document.getElementById('prod-baohanh');
      if (bh) payload.baoHanh = bh.value;
      const cbq = document.getElementById('prod-canbq');
      if (cbq) payload.canBaoQuanCanThan = cbq.value;
    } else {
      const cl = document.getElementById('prod-chatlieu');
      if (cl) payload.chatLieu = cl.value;
    }

    const endpoint = isEdit ? '/api/admin/products/update' : '/api/admin/products/add';
    try {
      const res = await fetch(`${this.apiBase}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.closeModal('modal-product-form');
        this.loadAdminProducts();
        this.loadProducts();
      } else {
        this.showToast(data.message || 'Thao tác sản phẩm thất bại.', true);
      }
    } catch (err) {
      this.showToast('Lỗi gửi dữ liệu sản phẩm.', true);
    }
  }

  async deleteProduct(maSP) {
    if (!confirm(`Bạn có chắc muốn xóa sản phẩm ${maSP}?`)) return;
    try {
      const res = await fetch(`${this.apiBase}/api/admin/products/delete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ maSP })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.loadAdminProducts();
        this.loadProducts();
      } else {
        this.showToast(data.message || 'Xóa sản phẩm thất bại.', true);
      }
    } catch (e) {
      this.showToast('Lỗi xóa sản phẩm.', true);
    }
  }

  openStockModal(maSP, tenSP) {
    document.getElementById('stock-ma-sp').value = maSP;
    document.getElementById('stock-sp-name').textContent = `${maSP} - ${tenSP}`;
    document.getElementById('stock-delta').value = '20';
    this.openModal('modal-stock-form');
  }

  async saveStock(e) {
    e.preventDefault();
    const maSP = document.getElementById('stock-ma-sp').value;
    const delta = parseInt(document.getElementById('stock-delta').value, 10) || 0;
    try {
      const res = await fetch(`${this.apiBase}/api/admin/products/stock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ maSP, delta })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.closeModal('modal-stock-form');
        this.loadAdminProducts();
        this.loadProducts();
      } else {
        this.showToast(data.message || 'Cập nhật kho thất bại.', true);
      }
    } catch (e) {
      this.showToast('Lỗi cập nhật kho.', true);
    }
  }

  // Tab 3: Kho & Nhà cung cấp
  async loadAdminWarehouse() {
    try {
      // Cảnh báo MinHeap
      const resAlerts = await fetch(`${this.apiBase}/api/admin/warehouse/alerts`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (resAlerts.ok) {
        const alerts = await resAlerts.json();
        this.renderAdminAlerts(alerts);
      }

      // Kho hàng
      const resWh = await fetch(`${this.apiBase}/api/admin/warehouses`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (resWh.ok) {
        this.adminWarehouses = await resWh.json();
        this.renderAdminWarehouses(this.adminWarehouses);
      }

      // Nhà cung cấp
      const resSup = await fetch(`${this.apiBase}/api/admin/suppliers`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (resSup.ok) {
        this.adminSuppliers = await resSup.json();
        this.renderAdminSuppliers(this.adminSuppliers);
      }
    } catch (e) {}
  }

  renderAdminAlerts(alerts) {
    const container = document.getElementById('adm-alerts-container');
    if (!container) return;

    const expiryAlerts = alerts.expiryAlerts || [];
    const disposedAlerts = alerts.disposedAlerts || [];
    const stockAlerts = alerts.stockAlerts || [];

    const expHtml = expiryAlerts.map(a => {
      const nhom = a.loaiSP === 'TUOI_SONG' ? 'Tươi sống' : 'Thực phẩm thường';
      return `
      <div style="padding: 10px 14px; background: #fef9c3; border: 1px solid #fde047; border-radius: 10px; margin-bottom: 8px; font-size: 13px; display: flex; justify-content: space-between; align-items: center; gap: 12px;">
        <div style="min-width: 0; flex: 1;">
          <strong>${a.maSP}</strong> - ${a.tenSP}
          <div style="font-size: 12px; color: #854d0e; margin-top: 2px;">
            ${nhom} • Còn <strong>${a.conLaiNgay} ngày</strong> (Cảnh báo ≤ ${a.nguongCanhBao}d, Tiêu hủy ≤ ${a.nguongTieuHuy}d) • Tồn: <strong>${a.tonKho}</strong>
          </div>
        </div>
        <button type="button" class="btn btn-outline btn-sm" style="white-space: nowrap; flex-shrink: 0;" onclick="App.restockBatch('${a.maSP}', '${a.tenSP.replace(/'/g, "\\'")}')">+ Nhập lô mới</button>
      </div>
    `;
    }).join('') || '<p class="empty-sub">Không có mặt hàng nào sắp hết hạn cần đặt thêm.</p>';

    const disposedHtml = disposedAlerts.map(d => {
      const nhom = d.loaiSP === 'TUOI_SONG' ? 'Tươi sống' : 'Thực phẩm thường';
      const lyDo = d.conLaiNgay <= 0
        ? `Đã quá hạn (${Math.abs(d.conLaiNgay)} ngày)`
        : `Còn ${d.conLaiNgay} ngày ≤ ngưỡng tiêu hủy (${d.nguongTieuHuy} ngày)`;
      const thongTinHuy = d.soLuongDaTieuHuy > 0
        ? ` • Đã tiêu hủy tự động: <strong>${d.soLuongDaTieuHuy}</strong>`
        : '';
      return `
      <div style="padding: 10px 14px; background: #fee2e2; border: 1px solid #fca5a5; border-radius: 10px; margin-bottom: 8px; font-size: 13px; display: flex; justify-content: space-between; align-items: center; gap: 12px;">
        <div style="min-width: 0; flex: 1;">
          <strong style="color: #991b1b;">${d.maSP}</strong> - ${d.tenSP}
          <div style="font-size: 12px; color: #991b1b; margin-top: 2px;">
            ${nhom} • ${lyDo}${thongTinHuy} • Tồn: <strong>${d.tonKho}</strong> (Ngừng bán)
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" style="white-space: nowrap; flex-shrink: 0;" onclick="App.restockBatch('${d.maSP}', '${d.tenSP.replace(/'/g, "\\'")}')">Nhập lô mới</button>
      </div>
    `;
    }).join('') || '<p class="empty-sub">Không có lô hàng nào bị tiêu hủy hoặc hết hạn.</p>';

    const stockHtml = stockAlerts.map(s => `
      <div style="padding: 8px 14px; background: var(--princeton-orange-light); border-radius: 8px; margin-bottom: 6px; font-size: 13px; display: flex; justify-content: space-between; align-items: center; gap: 12px;">
        <span style="min-width: 0; flex: 1;"><strong>${s.maSP}</strong> - ${s.tenSP} (Tồn kho thấp: <strong>${s.tonKho}</strong>)</span>
        <button type="button" class="btn btn-outline btn-sm" style="white-space: nowrap; flex-shrink: 0;" onclick="App.restockBatch('${s.maSP}', '${s.tenSP.replace(/'/g, "\\'")}')">+ Nhập thêm</button>
      </div>
    `).join('') || '<p class="empty-sub">Không có sản phẩm nào thiếu hàng.</p>';

    container.innerHTML = `
      <div>
        <h4 style="font-size: 14px; margin-bottom: 8px; color: #92400e;">🟡 Cảnh Báo Sắp Hết Hạn — Đặt Nhập Thêm (Khô ≤ 15d • Tươi ≤ 3d)</h4>
        ${expHtml}
      </div>
      <div>
        <h4 style="font-size: 14px; margin-bottom: 8px; color: #b91c1c;">🔴 Lô Hàng Đã Tự Động Tiêu Hủy / Hết Hạn (Khô ≤ 5d • Tươi ≤ 0d)</h4>
        ${disposedHtml}
      </div>
      <div style="grid-column: 1 / -1; margin-top: 6px;">
        <h4 style="font-size: 14px; margin-bottom: 8px;">📦 Tồn Kho Thấp (≤ 10 chiếc)</h4>
        ${stockHtml}
      </div>
    `;
  }

  async restockBatch(maSP, tenSP = '') {
    const raw = prompt(`Nhập số lượng cho lô hàng mới của [${maSP}] ${tenSP}\n(Ngày sản xuất sẽ được cập nhật về hôm nay):`, '30');
    if (raw === null) return;
    const soLuong = parseInt(raw, 10);
    if (isNaN(soLuong) || soLuong < 1 || soLuong > 10000) {
      this.showToast('Số lượng nhập phải từ 1 đến 10000!', true);
      return;
    }
    try {
      const res = await fetch(`${this.apiBase}/api/admin/products/restock-batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ maSP, soLuong })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.loadAdminWarehouse();
        this.loadAdminProducts();
        this.loadAdminOrders();
        this.loadProducts();
      } else {
        this.showToast(data.message || 'Không thể nhập lô hàng mới.', true);
      }
    } catch (e) {
      this.showToast('Lỗi kết nối khi nhập lô hàng mới.', true);
    }
  }

  renderAdminWarehouses(whs) {
    const tbody = document.getElementById('adm-warehouses-tbody');
    if (!tbody) return;
    tbody.innerHTML = whs.map(w => `
      <tr>
        <td><strong>${w.maKho}</strong></td>
        <td>${w.viTri}</td>
        <td>${w.sucChua}</td>
        <td>${w.maSanPham} (${w.tenSanPham})</td>
        <td><strong style="color: var(--princeton-orange);">${w.tonKho}</strong></td>
        <td>
          <button type="button" class="btn btn-outline btn-sm" onclick="App.openEditWarehouseModal('${w.maKho}')">Sửa</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="App.deleteWarehouse('${w.maKho}')" style="color: var(--princeton-orange);">Xóa</button>
        </td>
      </tr>
    `).join('');
  }

  openAddWarehouseModal() {
    document.getElementById('warehouse-form-title').textContent = 'Thêm Kho Hàng Mới';
    document.getElementById('wh-ma').value = '';
    document.getElementById('wh-ma').readOnly = false;
    document.getElementById('wh-vitri').value = '';
    document.getElementById('wh-succhua').value = '5000';
    document.getElementById('wh-masp').value = '';
    this.openModal('modal-warehouse-form');
  }

  openEditWarehouseModal(maKho) {
    const w = this.adminWarehouses.find(item => item.maKho === maKho);
    if (!w) return;
    document.getElementById('warehouse-form-title').textContent = `Sửa Kho Hàng ${maKho}`;
    document.getElementById('wh-ma').value = w.maKho;
    document.getElementById('wh-ma').readOnly = true;
    document.getElementById('wh-vitri').value = w.viTri;
    document.getElementById('wh-succhua').value = w.sucChua;
    document.getElementById('wh-masp').value = w.maSanPham;
    this.openModal('modal-warehouse-form');
  }

  async saveWarehouse(e) {
    e.preventDefault();
    const payload = {
      maKho: document.getElementById('wh-ma').value.trim(),
      viTri: document.getElementById('wh-vitri').value.trim(),
      sucChua: document.getElementById('wh-succhua').value,
      maSanPham: document.getElementById('wh-masp').value.trim()
    };
    try {
      const res = await fetch(`${this.apiBase}/api/admin/warehouses/save`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.closeModal('modal-warehouse-form');
        this.loadAdminWarehouse();
      } else {
        this.showToast(data.message || 'Lưu kho thất bại.', true);
      }
    } catch (err) {
      this.showToast('Lỗi gửi dữ liệu kho.', true);
    }
  }

  async deleteWarehouse(maKho) {
    if (!confirm(`Bạn có chắc muốn xóa kho ${maKho}?`)) return;
    try {
      const res = await fetch(`${this.apiBase}/api/admin/warehouses/delete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ maKho })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.loadAdminWarehouse();
      } else {
        this.showToast(data.message || 'Xóa kho thất bại.', true);
      }
    } catch (e) {
      this.showToast('Lỗi xóa kho.', true);
    }
  }

  renderAdminSuppliers(sups) {
    const tbody = document.getElementById('adm-suppliers-tbody');
    if (!tbody) return;
    tbody.innerHTML = sups.map(s => `
      <tr>
        <td><strong>${s.maNCC}</strong></td>
        <td>${s.tenCongTy}</td>
        <td>${s.diaChi}</td>
        <td>${s.sdt}</td>
        <td>${s.danhMuc}</td>
        <td>
          <button type="button" class="btn btn-outline btn-sm" onclick="App.openEditSupplierModal('${s.maNCC}')">Sửa</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="App.deleteSupplier('${s.maNCC}')" style="color: var(--princeton-orange);">Xóa</button>
        </td>
      </tr>
    `).join('');
  }

  openAddSupplierModal() {
    document.getElementById('supplier-form-title').textContent = 'Thêm Nhà Cung Cấp Mới';
    document.getElementById('ncc-ma').value = '';
    document.getElementById('ncc-ma').readOnly = false;
    document.getElementById('ncc-ten').value = '';
    document.getElementById('ncc-diachi').value = '';
    document.getElementById('ncc-sdt').value = '';
    document.getElementById('ncc-danhmuc').value = '';
    this.openModal('modal-supplier-form');
  }

  openEditSupplierModal(maNCC) {
    const s = this.adminSuppliers.find(item => item.maNCC === maNCC);
    if (!s) return;
    document.getElementById('supplier-form-title').textContent = `Sửa Nhà Cung Cấp ${maNCC}`;
    document.getElementById('ncc-ma').value = s.maNCC;
    document.getElementById('ncc-ma').readOnly = true;
    document.getElementById('ncc-ten').value = s.tenCongTy;
    document.getElementById('ncc-diachi').value = s.diaChi;
    document.getElementById('ncc-sdt').value = s.sdt;
    document.getElementById('ncc-danhmuc').value = s.danhMuc;
    this.openModal('modal-supplier-form');
  }

  async saveSupplier(e) {
    e.preventDefault();
    const payload = {
      maNCC: document.getElementById('ncc-ma').value.trim(),
      tenCongTy: document.getElementById('ncc-ten').value.trim(),
      diaChi: document.getElementById('ncc-diachi').value.trim(),
      sdt: document.getElementById('ncc-sdt').value.trim(),
      danhMuc: document.getElementById('ncc-danhmuc').value.trim()
    };
    try {
      const res = await fetch(`${this.apiBase}/api/admin/suppliers/save`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.closeModal('modal-supplier-form');
        this.loadAdminWarehouse();
      } else {
        this.showToast(data.message || 'Lưu nhà cung cấp thất bại.', true);
      }
    } catch (err) {
      this.showToast('Lỗi gửi dữ liệu nhà cung cấp.', true);
    }
  }

  async deleteSupplier(maNCC) {
    if (!confirm(`Bạn có chắc muốn xóa nhà cung cấp ${maNCC}?`)) return;
    try {
      const res = await fetch(`${this.apiBase}/api/admin/suppliers/delete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ maNCC })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.loadAdminWarehouse();
      } else {
        this.showToast(data.message || 'Xóa nhà cung cấp thất bại.', true);
      }
    } catch (e) {
      this.showToast('Lỗi xóa nhà cung cấp.', true);
    }
  }

  populateSupplierSelect(selectId, selectedVal = '') {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const sups = this.adminSuppliers.length > 0 ? this.adminSuppliers : [
      { maNCC: 'NCC01', tenCongTy: 'Gạo & Nông sản Việt' },
      { maNCC: 'NCC02', tenCongTy: 'Acecook Việt Nam' },
      { maNCC: 'NCC03', tenCongTy: 'Masan Consumer' },
      { maNCC: 'NCC04', tenCongTy: 'Vinamilk' },
      { maNCC: 'NCC06', tenCongTy: 'Biển Đông Hải Sản' },
      { maNCC: 'NCC09', tenCongTy: 'FPT Digital Retail' },
      { maNCC: 'NCC10', tenCongTy: 'Sunhouse Việt Nam' }
    ];
    sel.innerHTML = sups.map(s => `
      <option value="${s.maNCC}" ${s.maNCC === selectedVal ? 'selected' : ''}>${s.maNCC} - ${s.tenCongTy}</option>
    `).join('');
  }

  // Tab 4: Doanh thu & Báo cáo & Biểu đồ cột SVG
  async loadAdminRevenues(startDate = '', endDate = '') {
    try {
      let url = `${this.apiBase}/api/admin/revenues`;
      if (startDate || endDate) {
        url += `?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`;
      }
      const res = await fetch(url, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (res.ok) {
        const data = await res.json();
        this.renderAdminRevenues(data);
      }
    } catch (e) {
      console.error('Lỗi nạp doanh thu:', e);
    }
  }

  filterRevenues() {
    const start = document.getElementById('rev-start-date').value;
    const end = document.getElementById('rev-end-date').value;
    this.loadAdminRevenues(start, end);
  }

  resetRevenueFilter() {
    document.getElementById('rev-start-date').value = '';
    document.getElementById('rev-end-date').value = '';
    this.loadAdminRevenues();
  }

  renderAdminRevenues(data) {
    document.getElementById('kpi-total-revenue').textContent = this.formatCurrency(data.tongDoanhThu);
    document.getElementById('kpi-total-orders').textContent = data.tongSoDon;
    document.getElementById('kpi-total-days').textContent = data.soNgay;

    // Lam tron so nguyen chuan tien te VND tu thuat toan backend
    const avg = data.trungBinh !== undefined ? Math.round(data.trungBinh) : (data.danhSach && data.danhSach.length > 0 ? Math.round(data.tongDoanhThu / data.danhSach.length) : 0);
    document.getElementById('kpi-avg-revenue').textContent = this.formatCurrency(avg);

    // Ve bieu do cot ket hop duong xu huong (Linear Regression Trendline)
    this.renderRevenueChart(data);

    // Bang doanh thu
    const tbody = document.getElementById('adm-revenues-tbody');
    if (!tbody) return;
    if (!data.danhSach || data.danhSach.length === 0) {
      tbody.innerHTML = `<tr><td colspan="3" class="empty-state">Không có dữ liệu doanh thu trong khoảng thời gian này.</td></tr>`;
      return;
    }
    tbody.innerHTML = data.danhSach.map(d => `
      <tr>
        <td><strong>${d.ngay}</strong></td>
        <td><strong style="color: var(--princeton-orange);">${this.formatCurrency(d.doanhThu)}</strong></td>
        <td>${d.soDon} đơn hàng</td>
      </tr>
    `).join('');
  }

  renderRevenueChart(data) {
    const container = document.getElementById('revenue-chart-svg');
    if (!container) return;
    const days = data.danhSach || [];
    if (!days || days.length === 0) {
      container.innerHTML = '<p class="empty-sub">Chưa có dữ liệu vẽ biểu đồ.</p>';
      return;
    }

    const shortMoney = (v) => {
      const n = Number(v) || 0;
      if (n >= 1000000) return (n / 1000000).toFixed(2).replace(/\.?0+$/, '').replace('.', ',') + 'tr';
      if (n >= 1000) return Math.round(n / 1000) + 'k';
      return Math.round(n) + 'đ';
    };

    const forecastVal = Math.max(0, Math.round(Number(data.duBaoNgayKe) || 0));
    const maxRev = Math.max(...days.map(d => Number(d.doanhThu) || 0), forecastVal, 100000);

    const svgWidth = 680;
    const baseY = 188;
    const maxBarHeight = 140;
    const padX = 28;
    const totalSlots = days.length + 1;
    const slotW = (svgWidth - padX * 2) / totalSlots;
    const barWidth = Math.min(40, Math.max(16, slotW - 18));

    const bars = days.map((d, idx) => {
      const val = Number(d.doanhThu) || 0;
      const h = val > 0 ? Math.max(4, (val / maxRev) * maxBarHeight) : 0;
      const x = padX + idx * slotW + (slotW - barWidth) / 2;
      const y = baseY - h;
      const cx = x + barWidth / 2;

      return `
        <rect x="${x}" y="${y}" width="${barWidth}" height="${h}" rx="6" fill="var(--princeton-orange)">
          <title>${d.ngay}: ${this.formatCurrency(val)} (${d.soDon} đơn)</title>
        </rect>
        <text x="${cx}" y="${y - 6}" font-size="10" font-weight="600" fill="var(--space-indigo)" text-anchor="middle">
          ${shortMoney(val)}
        </text>
        <text x="${cx}" y="206" font-size="10.5" font-weight="700" fill="var(--space-indigo)" text-anchor="middle">
          ${d.ngay.slice(5)}
        </text>
      `;
    }).join('');

    // Vach ngan va cot Du bao ngay ke tiep rieng biet o cuoi ben phai (khong de len cot thong ke)
    const divX = padX + days.length * slotW;
    const fH = forecastVal > 0 ? Math.max(4, (forecastVal / maxRev) * maxBarHeight) : 2;
    const fX = divX + (slotW - barWidth) / 2;
    const fY = baseY - fH;
    const fCx = fX + barWidth / 2;

    const forecastBarSvg = `
      <line x1="${divX}" y1="28" x2="${divX}" y2="${baseY}" stroke="var(--space-indigo)" stroke-opacity="0.22" stroke-width="1.5" stroke-dasharray="4,4" />
      <rect x="${fX}" y="${fY}" width="${barWidth}" height="${fH}" rx="6" fill="var(--pearl-aqua)" fill-opacity="0.45" stroke="var(--space-indigo)" stroke-width="2" stroke-dasharray="5,3">
        <title>Dự báo ngày kế tiếp (OLS): ${this.formatCurrency(forecastVal)}</title>
      </rect>
      <text x="${fCx}" y="${fY - 6}" font-size="10" font-weight="700" fill="var(--space-indigo)" text-anchor="middle">
        ${shortMoney(forecastVal)}
      </text>
      <text x="${fCx}" y="206" font-size="10.5" font-weight="700" fill="var(--princeton-orange)" text-anchor="middle">
        Dự báo
      </text>
    `;

    const badgeInfo = data.nhanXuHuong ? `
      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; margin-bottom:10px; font-size:12.5px; color:var(--space-indigo); padding:6px 12px; background:var(--jasmine-light); border-radius:var(--radius-sm);">
        <div>📈 <strong>Xu hướng:</strong> <span style="color:var(--princeton-orange); font-weight:700;">${data.nhanXuHuong}</span> (${data.heSoGoc > 0 ? '+' : ''}${Math.round(data.heSoGoc || 0).toLocaleString('vi-VN')} đ/ngày)</div>
        <div style="display:flex; align-items:center; gap:14px;">
          <span style="display:inline-flex; align-items:center; gap:5px; font-size:11.5px;"><span style="width:10px; height:10px; border-radius:3px; background:var(--princeton-orange); display:inline-block;"></span>Thực tế</span>
          <span style="display:inline-flex; align-items:center; gap:5px; font-size:11.5px;"><span style="width:10px; height:10px; border-radius:3px; background:var(--pearl-aqua); border:1.5px dashed var(--space-indigo); display:inline-block;"></span>Dự báo ngày kế: <strong>${this.formatCurrency(forecastVal)}</strong></span>
        </div>
      </div>
    ` : '';

    container.innerHTML = `
      ${badgeInfo}
      <svg viewBox="0 0 ${svgWidth} 220" class="chart-svg" style="width:100%; height:auto;">
        <line x1="18" y1="${baseY}" x2="${svgWidth - 18}" y2="${baseY}" stroke="var(--jasmine)" stroke-width="2" />
        ${bars}
        ${forecastBarSvg}
      </svg>
    `;
  }

  // Tab 5: Quản lý tài khoản (CRUD)
  async loadAdminUsers() {
    try {
      const res = await fetch(`${this.apiBase}/api/admin/users`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (res.ok) {
        this.adminUsers = await res.json();
        this.renderAdminUsers(this.adminUsers);
      }
    } catch (e) {}
  }

  renderAdminUsers(users) {
    const tbody = document.getElementById('adm-users-tbody');
    if (!tbody) return;
    const currentId = this.currentUser ? this.currentUser.id : '';
    const currentName = this.currentUser ? this.currentUser.username : '';
    tbody.innerHTML = users.map(u => {
      const isSelf = (u.id === currentId || u.username === currentName);
      const deleteAction = isSelf
        ? `<span style="font-size: 11.5px; color: var(--space-indigo-light); font-weight: 500; padding: 4px 6px;" title="Tài khoản hiện tại của bạn không thể tự xóa">(Đang dùng)</span>`
        : `<button type="button" class="btn btn-outline btn-sm" onclick="App.deleteUser('${u.id}')" style="color: var(--princeton-orange);">Xóa</button>`;
      return `
      <tr>
        <td><strong>${u.id}</strong></td>
        <td>${u.username}</td>
        <td><span class="tag-status ${u.role === 'ADMIN' ? 'tag-shipping' : 'tag-pending'}">${u.role}</span></td>
        <td>${u.hoTen}</td>
        <td>${u.soDienThoai}</td>
        <td>${u.diaChi}</td>
        <td>
          <button type="button" class="btn btn-outline btn-sm" onclick="App.openEditUserModal('${u.id}')">Sửa</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="App.openResetPasswordModal('${u.id}', '${u.username}')">Đổi MK</button>
          ${deleteAction}
        </td>
      </tr>
    `}).join('');
  }

  openAddUserModal() {
    this.isRegisterMode = false;
    this.usernameExists = false;
    document.getElementById('user-form-title').textContent = 'Thêm Tài Khoản Mới';
    document.getElementById('usr-id').value = '';
    document.getElementById('usr-role').disabled = false;
    document.getElementById('usr-role').value = 'CUSTOMER';
    const usrName = document.getElementById('usr-username');
    if (usrName) {
      usrName.value = '';
      usrName.readOnly = false;
      usrName.style.borderColor = '';
    }
    const feedback = document.getElementById('usr-username-feedback');
    if (feedback) { feedback.style.display = 'none'; feedback.textContent = ''; }
    document.getElementById('usr-password-group').style.display = 'block';
    document.getElementById('usr-password').value = '';
    document.getElementById('usr-password').required = true;
    document.getElementById('usr-hoten').value = '';
    document.getElementById('usr-sdt').value = '';
    document.getElementById('usr-diachi').value = '';
    const submitBtn = document.querySelector('#form-user button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Lưu Tài Khoản';
    this.openModal('modal-user-form');
  }

  openEditUserModal(userId) {
    this.isRegisterMode = false;
    this.usernameExists = false;
    const u = this.adminUsers.find(item => item.id === userId);
    if (!u) return;
    document.getElementById('user-form-title').textContent = `Sửa Tài Khoản ${u.username}`;
    document.getElementById('usr-id').value = u.id;
    document.getElementById('usr-role').value = u.role;
    document.getElementById('usr-role').disabled = true;
    const usrName = document.getElementById('usr-username');
    if (usrName) {
      usrName.value = u.username;
      usrName.readOnly = true;
      usrName.style.borderColor = '';
    }
    const feedback = document.getElementById('usr-username-feedback');
    if (feedback) { feedback.style.display = 'none'; feedback.textContent = ''; }
    document.getElementById('usr-password-group').style.display = 'none';
    document.getElementById('usr-password').required = false;
    document.getElementById('usr-hoten').value = u.hoTen;
    document.getElementById('usr-sdt').value = u.soDienThoai;
    document.getElementById('usr-diachi').value = u.diaChi;
    const submitBtn = document.querySelector('#form-user button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Cập Nhật Tài Khoản';
    this.openModal('modal-user-form');
  }

  async checkUsernameRealtime(val) {
    const feedback = document.getElementById('usr-username-feedback');
    const input = document.getElementById('usr-username');
    if (!feedback || !input) return;

    if (input.readOnly) {
      feedback.style.display = 'none';
      return;
    }

    if (!val) {
      feedback.style.display = 'none';
      input.style.borderColor = '';
      this.usernameExists = false;
      return;
    }

    if (val.length < 3) {
      feedback.style.display = 'block';
      feedback.style.color = '#64748b';
      feedback.textContent = 'ℹ️ Tên đăng nhập phải từ 3 đến 30 ký tự.';
      input.style.borderColor = '';
      this.usernameExists = false;
      return;
    }

    const regex = /^[a-zA-Z0-9_]+$/;
    if (!regex.test(val)) {
      feedback.style.display = 'block';
      feedback.style.color = '#ef4444';
      feedback.textContent = '⚠️ Chỉ gồm chữ cái không dấu, chữ số và dấu gạch dưới.';
      input.style.borderColor = '#ef4444';
      this.usernameExists = true;
      return;
    }

    try {
      const res = await fetch(`${this.apiBase}/api/check-username?username=${encodeURIComponent(val)}`);
      if (res.ok) {
        const data = await res.json();
        feedback.style.display = 'block';
        if (data.exists) {
          feedback.style.color = '#ef4444';
          feedback.textContent = '❌ Tên đăng nhập đã tồn tại! Vui lòng chọn tên khác.';
          input.style.borderColor = '#ef4444';
          this.usernameExists = true;
        } else {
          feedback.style.color = '#10b981';
          feedback.textContent = '✅ Tên đăng nhập hợp lệ và có thể sử dụng.';
          input.style.borderColor = '#10b981';
          this.usernameExists = false;
        }
      }
    } catch (e) {
      console.warn('Lỗi kiểm tra tên đăng nhập qua Trie:', e);
    }
  }

  async saveUser(e) {
    e.preventDefault();
    const id = document.getElementById('usr-id').value;
    const role = document.getElementById('usr-role').value;
    const username = document.getElementById('usr-username').value.trim();
    const password = document.getElementById('usr-password').value;
    const hoTen = document.getElementById('usr-hoten').value.trim();
    const soDienThoai = document.getElementById('usr-sdt').value.trim();
    const diaChi = document.getElementById('usr-diachi').value.trim();

    if ((this.isRegisterMode || !id) && this.usernameExists) {
      this.showToast('Tên đăng nhập đã tồn tại! Vui lòng chọn tên khác.', true);
      return;
    }

    if (this.isRegisterMode || !this.token) {
      // Đăng ký khách hàng (Public API)
      try {
        const res = await fetch(`${this.apiBase}/api/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password, hoTen, soDienThoai, diaChi })
        });
        const data = await res.json();
        if (data.success) {
          this.showToast(data.message);
          this.closeModal('modal-user-form');
          // Điền tên vào ô đăng nhập để tiện đăng nhập ngay
          const loginUser = document.getElementById('login-username');
          if (loginUser) loginUser.value = username;
          const loginPass = document.getElementById('login-password');
          if (loginPass) { loginPass.value = ''; loginPass.focus(); }
          this.selectRole('customer');
        } else {
          this.showToast(data.message || 'Đăng ký tài khoản thất bại.', true);
        }
      } catch (err) {
        this.showToast('Lỗi gửi dữ liệu đăng ký.', true);
      }
      return;
    }

    try {
      const res = await fetch(`${this.apiBase}/api/admin/users/save`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ id, role, username, password, hoTen, soDienThoai, diaChi })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.closeModal('modal-user-form');
        this.loadAdminUsers();
      } else {
        this.showToast(data.message || 'Lưu tài khoản thất bại.', true);
      }
    } catch (err) {
      this.showToast('Lỗi gửi dữ liệu tài khoản.', true);
    }
  }

  async deleteUser(userId) {
    if (!confirm(`Bạn có chắc muốn xóa tài khoản ID ${userId}?`)) return;
    try {
      const res = await fetch(`${this.apiBase}/api/admin/users/delete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ id: userId })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.loadAdminUsers();
      } else {
        this.showToast(data.message || 'Xóa tài khoản thất bại.', true);
      }
    } catch (e) {
      this.showToast('Lỗi xóa tài khoản.', true);
    }
  }

  openResetPasswordModal(userId, username) {
    document.getElementById('reset-user-id').value = userId;
    document.getElementById('reset-user-info').textContent = `Tài khoản: ${username} (ID: ${userId})`;
    document.getElementById('reset-new-password').value = '';
    this.openModal('modal-password-form');
  }

  async saveResetPassword(e) {
    e.preventDefault();
    const userId = document.getElementById('reset-user-id').value;
    const newPassword = document.getElementById('reset-new-password').value;
    try {
      const res = await fetch(`${this.apiBase}/api/admin/users/password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`
        },
        body: JSON.stringify({ userId, newPassword })
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        this.closeModal('modal-password-form');
      } else {
        this.showToast(data.message || 'Đổi mật khẩu thất bại.', true);
      }
    } catch (e) {
      this.showToast('Lỗi đổi mật khẩu.', true);
    }
  }

  // Tab 6: Đánh giá & Khiếu nại
  async loadAdminReviews() {
    try {
      const res = await fetch(`${this.apiBase}/api/admin/reviews`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (res.ok) {
        const reviews = await res.json();
        this.renderAdminReviews(reviews);
      }
    } catch (e) {}
  }

  renderAdminReviews(reviews) {
    const tbody = document.getElementById('adm-reviews-tbody');
    if (!tbody) return;
    if (reviews.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-state">Chưa có đánh giá hoặc khiếu nại nào từ khách hàng.</td></tr>`;
      return;
    }
    tbody.innerHTML = reviews.map(r => {
      const canResolve = r.laKhieuNai && r.trangThaiMa === 'DANG_GIAO';
      const isClosedComplaint = r.laKhieuNai && r.trangThaiMa !== 'DANG_GIAO';
      const typeBadgeClass = canResolve ? 'tag-cancelled' : (isClosedComplaint ? '' : 'tag-completed');
      const typeBadgeStyle = isClosedComplaint
        ? 'style="background: var(--floral-white-dark); color: var(--space-indigo-light); border: 1px solid var(--jasmine);"'
        : '';
      const typeBadgeText = canResolve
        ? 'Khiếu nại đang mở'
        : (isClosedComplaint ? 'Phản ánh (đơn đã đóng)' : 'Đánh giá hài lòng');

      const actionHtml = canResolve
        ? `<div style="display: flex; flex-wrap: wrap; gap: 6px; align-items: center;">
             <button type="button" class="btn btn-primary btn-sm" onclick="App.resolveComplaint('${r.maDonHang}', 'reship')">Giao lại</button>
             <button type="button" class="btn btn-danger btn-sm" onclick="App.resolveComplaint('${r.maDonHang}', 'refund_cancel')">Hủy & Hoàn tiền</button>
           </div>`
        : (r.noiDung && r.noiDung.includes('[Admin đã xử lý:')
            ? `<span class="tag-status tag-completed">Đã xử lý</span>`
            : (isClosedComplaint
                ? `<span style="font-size: 12px; color: var(--space-indigo-light);">Đơn đã đóng</span>`
                : `<span style="color: var(--space-indigo-light);">—</span>`));

      return `
      <tr>
        <td><strong>${r.maDanhGia}</strong></td>
        <td>
          <a href="javascript:void(0)" onclick="App.openOrderDetailById('${r.maDonHang}')">${r.maDonHang}</a>
          ${r.trangThai ? `<br/><span style="font-size: 11px; color: var(--space-indigo-light);">${r.trangThai}</span>` : ''}
        </td>
        <td>${r.tenKhachHang}</td>
        <td><strong style="color: var(--princeton-orange);">${'⭐'.repeat(r.soSao)}</strong> (${r.soSao}/5)</td>
        <td>${r.noiDung || '<em>Không có nhận xét</em>'}</td>
        <td>
          <span class="tag-status ${typeBadgeClass}" ${typeBadgeStyle}>
            ${typeBadgeText}
          </span>
        </td>
        <td>${r.thoiGian}</td>
        <td>${actionHtml}</td>
      </tr>
      `;
    }).join('');
  }

  // ------------------------------------------------------------------------
  // Modals Chi tiết sản phẩm & Đơn hàng
  // ------------------------------------------------------------------------
  async openProductDetail(productId) {
    try {
      const res = await fetch(`${this.apiBase}/api/products/detail?id=${encodeURIComponent(productId)}`);
      if (res.ok) {
        const sp = await res.json();
        document.getElementById('detail-product-title').textContent = `${sp.maSP} - ${sp.tenSP}`;
        let polyHtml = '';
        if (sp.loaiSP === 'THUONG') {
          polyHtml = `
            <p><strong>Loại:</strong> Thực phẩm thường</p>
            <p><strong>Hạn dùng:</strong> ${sp.hanSuDung} ngày (còn lại ~${sp.conLaiNgay} ngày)</p>
            <p><strong>Quy cách đóng gói:</strong> ${sp.quyCachDongGoi}</p>
          `;
        } else if (sp.loaiSP === 'TUOI_SONG') {
          polyHtml = `
            <p><strong>Loại:</strong> Thực phẩm tươi sống</p>
            <p><strong>Hạn dùng:</strong> ${sp.hanSuDung} ngày (còn lại ~${sp.conLaiNgay} ngày)</p>
            <p><strong>Nhiệt độ bảo quản:</strong> ${sp.nhietDoBaoQuan} °C</p>
          `;
        } else if (sp.loaiSP === 'CONG_NGHE') {
          polyHtml = `
            <p><strong>Loại:</strong> Thiết bị công nghệ & điện tử</p>
            <p><strong>Bảo hành:</strong> ${sp.thoiGianBaoHanh} tháng</p>
            <p><strong>Cần bảo quản cẩn thận:</strong> ${sp.canBaoQuanCanThan ? 'Có (chống va đập)' : 'Không'}</p>
          `;
        } else {
          polyHtml = `
            <p><strong>Loại:</strong> Đồ gia dụng</p>
            <p><strong>Chất liệu:</strong> ${sp.chatLieu}</p>
          `;
        }

        let expiryStatusHtml = '';
        if (sp.canTieuHuy || sp.daHetHan) {
          expiryStatusHtml = `<p style="color: #b91c1c; font-weight: 700;">⚠️ Trạng thái hạn dùng: Đã chạm ngưỡng tiêu hủy (≤ ${sp.nguongTieuHuy} ngày) — Tạm ngừng bán</p>`;
        } else if (sp.sapHetHan) {
          expiryStatusHtml = `<p style="color: #b45309; font-weight: 700;">⏳ Trạng thái hạn dùng: Sắp hết hạn (cảnh báo ≤ ${sp.nguongCanhBao} ngày)</p>`;
        }

        const biKhoaMua = !!(sp.canTieuHuy || sp.daHetHan || sp.soLuongTonKho <= 0);
        const btnLabel = (sp.canTieuHuy || sp.daHetHan)
          ? 'Sản phẩm hết hạn / Ngừng bán'
          : (sp.soLuongTonKho <= 0 ? 'Tạm hết hàng' : '+ Thêm Vào Giỏ Hàng');

        const theme = this.getProductTheme(sp);
        document.getElementById('detail-product-body').innerHTML = `
          <div style="background: ${theme.bg}; border: 1.5px solid ${theme.border}; border-radius: var(--radius-md); padding: 16px; display: flex; align-items: center; gap: 16px; margin-bottom: 16px;">
            <div class="product-cat-avatar" style="background: ${theme.circleBg}; width: 80px; height: 80px; flex-shrink: 0;">
              <img src="${theme.icon}" alt="${sp.tenSP}" class="cat-product-img" style="width: 56px; height: 56px;" />
              <span class="product-badge-emoji">${theme.badge}</span>
            </div>
            <div>
              <div style="font-size: 11.5px; font-weight: 700; color: var(--space-indigo-light); text-transform: uppercase;">${sp.danhMuc}</div>
              <div style="font-size: 16px; font-weight: 800; color: var(--space-indigo); line-height: 1.3;">${sp.tenSP}</div>
              <div style="font-size: 16px; font-weight: 800; color: var(--princeton-orange); margin-top: 4px;">${this.formatCurrency(sp.donGia)}</div>
            </div>
          </div>
          <div style="font-size: 14px; line-height: 1.8;">
            <p><strong>Mã sản phẩm:</strong> ${sp.maSP}</p>
            <p><strong>Tên sản phẩm:</strong> ${sp.tenSP}</p>
            <p><strong>Danh mục:</strong> ${sp.danhMuc}</p>
            <p><strong>Đơn giá:</strong> <span style="font-weight: 800; color: var(--princeton-orange);">${this.formatCurrency(sp.donGia)}</span></p>
            <p><strong>Số lượng tồn kho:</strong> ${sp.soLuongTonKho} chiếc</p>
            <p><strong>Mã nhà cung cấp:</strong> ${sp.maNCC}</p>
            <hr style="margin: 12px 0; border: none; border-top: 1px solid var(--jasmine-light);" />
            ${polyHtml}
            ${expiryStatusHtml}
          </div>
          <div style="margin-top: 20px;">
            <button type="button" class="btn btn-primary btn-block" ${biKhoaMua ? 'disabled' : ''} onclick="App.addToCart('${sp.maSP}'); App.closeModal('modal-product-detail');">
              ${btnLabel}
            </button>
          </div>
        `;
        this.openModal('modal-product-detail');
      }
    } catch (e) {
      this.showToast('Không thể lấy chi tiết sản phẩm.', true);
    }
  }

  async openOrderDetailById(orderId) {
    try {
      const res = await fetch(`${this.apiBase}/api/orders/lookup?id=${encodeURIComponent(orderId)}`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      const data = await res.json();
      if (data.success && data.order) {
        this.openOrderDetailModal(data.order);
      } else {
        this.showToast(data.message || 'Không tìm thấy chi tiết đơn hàng.', true);
      }
    } catch (e) {
      this.showToast('Lỗi xem chi tiết đơn hàng.', true);
    }
  }

  openOrderDetailModal(order) {
    document.getElementById('detail-order-title').textContent = `Chi Tiết Đơn Hàng ${order.maDonHang}`;
    const itemsHtml = order.chiTiet.map(ct => {
      const sp = this.allProducts.find(p => p.maSP === ct.maSP);
      const theme = this.getProductTheme(sp || { tenSP: ct.tenSP, maSP: ct.maSP });
      return `
      <tr>
        <td>
          <div style="display: flex; align-items: center; gap: 10px;">
            <div style="width: 32px; height: 32px; border-radius: 50%; background: ${theme.bg}; border: 1px solid ${theme.border}; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
              <img src="${theme.icon}" style="width: 22px; height: 22px; object-fit: contain;" />
            </div>
            <div>
              <strong>${ct.maSP}</strong> - ${ct.tenSP}
            </div>
          </div>
        </td>
        <td>${ct.soLuong}</td>
        <td>${this.formatCurrency(ct.donGia)}</td>
        <td><strong style="color: var(--princeton-orange);">${this.formatCurrency(ct.thanhTien)}</strong></td>
      </tr>
      `;
    }).join('');

    let reviewHtml = '';
    if (order.danhGia) {
      reviewHtml = `
        <div style="margin-top: 16px; padding: 12px; background: var(--jasmine-light); border-radius: 8px;">
          <strong>Phản hồi của khách hàng:</strong>
          <div>Số sao: <strong>${'⭐'.repeat(order.danhGia.soSao)}</strong> (${order.danhGia.soSao}/5)</div>
          <div>Ý kiến: ${order.danhGia.noiDung || '<em>Không có</em>'}</div>
          <div>Loại: <strong>${order.danhGia.khieuNai ? 'Khiếu nại sự cố' : 'Đánh giá bình thường'}</strong></div>
        </div>
      `;
    }

    document.getElementById('detail-order-body').innerHTML = `
      <div style="font-size: 13.5px; line-height: 1.8; margin-bottom: 16px;">
        <p><strong>Mã đơn hàng:</strong> ${order.maDonHang}</p>
        <p><strong>Ngày đặt:</strong> ${order.ngayDat}</p>
        <p><strong>Người nhận:</strong> ${order.tenKhachHang} (${order.sdt})</p>
        <p><strong>Địa chỉ:</strong> ${order.diaChi}</p>
        ${order.khoXuat ? `<p><strong>Tuyến vận chuyển:</strong> ${order.khoXuat} (~${order.quangDuongKm || 0} km) • ${order.loaiXe || ''}</p>` : ''}
        ${order.thoiGianGiaoDuKien ? `<p><strong>Dự kiến giao:</strong> ${order.thoiGianGiaoDuKien}${order.nhanThoiGianGiao ? ` (${order.nhanThoiGianGiao})` : ''}</p>` : ''}
        ${order.phiVanChuyen ? `<p><strong>Tiền hàng:</strong> ${this.formatCurrency(order.tienHang || 0)} &nbsp;|&nbsp; <strong>Phí ship:</strong> ${this.formatCurrency(order.phiVanChuyen)} &nbsp;|&nbsp; <strong>Tổng cộng:</strong> <span style="color: var(--princeton-orange); font-weight: 700;">${this.formatCurrency(order.tongTien)}</span></p>` : ''}
        <p><strong>Trạng thái:</strong> <span class="tag-status tag-pending">${order.trangThai}</span></p>
      </div>
      <h4 style="font-size: 14px; margin-bottom: 8px;">Danh Sách Mặt Hàng (ChiTietDonHang):</h4>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Sản Phẩm</th>
              <th>Số Lượng</th>
              <th>Đơn Giá</th>
              <th>Thành Tiền</th>
            </tr>
          </thead>
          <tbody>
            ${itemsHtml}
          </tbody>
        </table>
      </div>
      <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 16px; font-size: 16px; font-weight: 800;">
        <span>Tổng giá trị đơn:</span>
        <span style="color: var(--princeton-orange);">${this.formatCurrency(order.tongTien)}</span>
      </div>
      ${reviewHtml}
    `;
    this.openModal('modal-order-detail');
  }

  // ------------------------------------------------------------------------
  // Tab 7: AI Dự đoán xu hướng khách hàng (Tính năng 19 - Gaussian Naive Bayes)
  // ------------------------------------------------------------------------
  switchPredictionTab(tab) {
    const btnQuayLai = document.getElementById('btn-pred-quaylai');
    const btnNhom = document.getElementById('btn-pred-nhom');
    const wrapQuayLai = document.getElementById('pred-wrap-quaylai');
    const wrapNhom = document.getElementById('pred-wrap-nhom');

    if (tab === 'nhom') {
      if (btnQuayLai) btnQuayLai.classList.remove('active');
      if (btnNhom) btnNhom.classList.add('active');
      if (wrapQuayLai) wrapQuayLai.classList.add('hidden');
      if (wrapNhom) wrapNhom.classList.remove('hidden');
      this.loadAdminPredictions('nhom');
    } else {
      if (btnQuayLai) btnQuayLai.classList.add('active');
      if (btnNhom) btnNhom.classList.remove('active');
      if (wrapQuayLai) wrapQuayLai.classList.remove('hidden');
      if (wrapNhom) wrapNhom.classList.add('hidden');
      this.loadAdminPredictions('quay-lai');
    }
  }

  async loadAdminPredictions(loai = 'quay-lai') {
    try {
      const res = await fetch(`${this.apiBase}/api/admin/predictions?loai=${loai}`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (res.ok) {
        const result = await res.json();
        const countEl = document.getElementById('pred-sample-count');
        if (countEl) countEl.textContent = `${result.soMau || 0} mẫu`;
        const timeEl = document.getElementById('pred-update-time');
        if (timeEl && result.thoiGian) {
          timeEl.textContent = new Date(result.thoiGian * 1000).toLocaleTimeString('vi-VN');
        }

        if (loai === 'nhom') {
          this.renderAdminPredictionsNhom(result.data || []);
        } else {
          this.renderAdminPredictionsQuayLai(result.data || []);
        }
      }
    } catch (e) {}
  }

  renderAdminPredictionsQuayLai(list) {
    const tbody = document.getElementById('pred-quaylai-tbody');
    if (!tbody) return;
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 24px; color: var(--space-indigo-light);">Chưa có dữ liệu dự đoán.</td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(item => {
      if (item.frequencyDon === 0) {
        return `
          <tr>
            <td><strong>${item.hoTen}</strong><br/><span style="font-size: 11.5px; color: var(--space-indigo-light);">${item.username} (${item.idKhachHang})</span></td>
            <td>-</td>
            <td><strong>0</strong> đơn</td>
            <td>0 đ</td>
            <td>-</td>
            <td><span class="tag-status tag-pending">Chưa có đơn</span></td>
            <td><span style="color: var(--space-indigo-light); font-size: 12px;">Chưa đủ dữ liệu</span></td>
          </tr>
        `;
      }
      let badgeClass = 'tag-success';
      if (item.mucDo === 'Trung bình') badgeClass = 'tag-pending';
      else if (item.mucDo === 'Thấp') badgeClass = 'tag-cancelled';

      return `
        <tr>
          <td><strong>${item.hoTen}</strong><br/><span style="font-size: 11.5px; color: var(--space-indigo-light);">${item.username} (${item.idKhachHang})</span></td>
          <td>${item.recencyNgay} ngày trước</td>
          <td><strong>${item.frequencyDon}</strong> đơn</td>
          <td>${this.formatCurrency(item.monetaryAOV)}</td>
          <td>⭐ ${item.satisfactionSao}</td>
          <td><span class="tag-status ${badgeClass}">${item.mucDo}</span></td>
          <td>
            <div style="display: flex; align-items: center; gap: 8px;">
              <div style="flex: 1; height: 8px; background: rgba(75, 46, 131, 0.1); border-radius: 4px; overflow: hidden; min-width: 60px;">
                <div style="width: ${item.xacSuatQuayLai}%; height: 100%; background: var(--princeton-orange); border-radius: 4px;"></div>
              </div>
              <strong style="color: var(--space-indigo); font-size: 13px; min-width: 44px; text-align: right;">${item.xacSuatQuayLai}%</strong>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  renderAdminPredictionsNhom(list) {
    const tbody = document.getElementById('pred-nhom-tbody');
    const summaryEl = document.getElementById('pred-nhom-summary');
    if (!tbody) return;

    if (list.length === 0) {
      if (summaryEl) summaryEl.style.display = 'none';
      tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 24px; color: var(--space-indigo-light);">Chưa có dữ liệu xu hướng sản phẩm.</td></tr>`;
      return;
    }

    const topItem = list.find(item => item.soDonHang > 0 && item.xacSuat > 0);
    if (summaryEl) {
      if (topItem) {
        summaryEl.style.display = 'block';
        summaryEl.innerHTML = `
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
            <div>
              <div style="font-size: 12px; color: var(--space-indigo-light); margin-bottom: 4px;">🏆 Dự báo từ dữ liệu toàn bộ khách hàng (tháng sau)</div>
              <div style="font-size: 16px; font-weight: 700; color: var(--space-indigo);">
                Sản phẩm có xác suất mua nhiều nhất: <span style="color: var(--princeton-orange);">${topItem.tenSanPham}</span>
                <span style="font-size: 12px; font-weight: 500; color: var(--space-indigo-light);">(${topItem.maSanPham} - ${topItem.loaiSP})</span>
              </div>
            </div>
            <div style="text-align: right;">
              <span class="tag-status tag-success" style="font-size: 13px; font-weight: 700;">Xác suất xu hướng: ${topItem.xacSuat}%</span>
              <div style="font-size: 11.5px; color: var(--space-indigo-light); margin-top: 4px;">
                ${topItem.soKhachMua} khách đã mua • ${topItem.soLuong30Ngay} sp/30 ngày
              </div>
            </div>
          </div>
        `;
      } else {
        summaryEl.style.display = 'none';
      }
    }

    tbody.innerHTML = list.map((item, idx) => {
      if (item.soDonHang === 0 || item.xuHuong === 'Chưa có dữ liệu') {
        return `
          <tr>
            <td><strong>#${idx + 1}</strong></td>
            <td><strong>${item.tenSanPham}</strong><br/><span style="font-size: 11.5px; color: var(--space-indigo-light);">${item.maSanPham}</span></td>
            <td>${item.loaiSP}</td>
            <td>0 khách</td>
            <td>0 / 0</td>
            <td><span class="tag-status tag-pending">Chưa có dữ liệu</span></td>
            <td><span style="color: var(--space-indigo-light); font-size: 12px;">0%</span></td>
          </tr>
        `;
      }

      let badgeClass = 'tag-success';
      if (item.xuHuong === 'Trung bình') badgeClass = 'tag-pending';
      else if (item.xuHuong === 'Thấp') badgeClass = 'tag-cancelled';

      const rankBadge = idx === 0 ? '🥇 #1' : idx === 1 ? '🥈 #2' : idx === 2 ? '🥉 #3' : `#${idx + 1}`;

      return `
        <tr>
          <td><strong>${rankBadge}</strong></td>
          <td><strong>${item.tenSanPham}</strong><br/><span style="font-size: 11.5px; color: var(--space-indigo-light);">${item.maSanPham} • ⭐ ${item.diemDanhGiaTB}</span></td>
          <td>${item.loaiSP}</td>
          <td><strong>${item.soKhachMua}</strong> khách</td>
          <td><strong>${item.soLuong30Ngay}</strong> / ${item.tongSoLuongBan}</td>
          <td><span class="tag-status ${badgeClass}">${item.xuHuong}</span></td>
          <td>
            <div style="display: flex; align-items: center; gap: 8px;">
              <div style="flex: 1; height: 8px; background: rgba(75, 46, 131, 0.1); border-radius: 4px; overflow: hidden; min-width: 60px;">
                <div style="width: ${item.xacSuat}%; height: 100%; background: var(--princeton-orange); border-radius: 4px;"></div>
              </div>
              <strong style="color: var(--space-indigo); font-size: 13px; min-width: 44px; text-align: right;">${item.xacSuat}%</strong>
            </div>
            <div style="font-size: 11px; color: var(--space-indigo-light); margin-top: 2px;">Tỷ trọng dự báo: ${item.tyLeDuBao}%</div>
          </td>
        </tr>
      `;
    }).join('');
  }

  async retrainPredictions() {
    try {
      const res = await fetch(`${this.apiBase}/api/admin/predictions/retrain`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      const data = await res.json();
      if (data.success) {
        this.showToast(data.message);
        const btnNhom = document.getElementById('btn-pred-nhom');
        const activeTab = (btnNhom && btnNhom.classList.contains('active')) ? 'nhom' : 'quay-lai';
        this.loadAdminPredictions(activeTab);
      } else {
        this.showToast(data.message || 'Huấn luyện thất bại.', true);
      }
    } catch (e) {
      this.showToast('Lỗi gửi yêu cầu huấn luyện.', true);
    }
  }

  async loadCustomerForecast() {
    const card = document.getElementById('cust-forecast-card');
    if (!card || !this.currentUser) return;
    try {
      const res = await fetch(`${this.apiBase}/api/customer/forecast`, {
        headers: { 'Authorization': `Bearer ${this.token}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.quayLai && data.nhomSP && data.quayLai.xacSuat > 0) {
          const titleEl = document.getElementById('cust-forecast-title');
          const descEl = document.getElementById('cust-forecast-desc');
          const badgeEl = document.getElementById('cust-forecast-suggestion-badge');
          const catIconEl = document.getElementById('cust-forecast-cat-icon');

          if (titleEl) titleEl.textContent = `Xin chào ${this.currentUser.hoTen || this.currentUser.username}!`;
          if (descEl) {
            descEl.innerHTML = `Hệ thống AI dự báo bạn có <strong style="color: var(--princeton-orange);">${data.quayLai.xacSuat}%</strong> khả năng quay lại mua sắm (Mức độ: ${data.quayLai.mucDo}).`;
          }
          if (badgeEl) {
            badgeEl.textContent = `Gợi ý cho bạn: ${data.nhomSP.nhomDuDoan} (${data.nhomSP.xacSuat}%)`;
            badgeEl.style.display = 'inline-block';
          }
          if (catIconEl) {
            catIconEl.innerHTML = data.quayLai.xacSuat >= 60 ? '😻' : '😸';
          }
          card.style.display = 'block';
        } else {
          card.style.display = 'none';
        }
      } else {
        card.style.display = 'none';
      }
    } catch (e) {
      card.style.display = 'none';
    }
  }

  // Tiện ích đóng mở Modal
  openModal(modalId) {
    const m = document.getElementById(modalId);
    if (m) m.classList.add('active');
  }

  closeModal(modalId) {
    const m = document.getElementById(modalId);
    if (m) m.classList.remove('active');
  }
}

// Khởi chạy App toàn cục
window.App = new MeoLogiApp();
if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', () => {
    window.App.init();
  });
} else {
  window.App.init();
}
