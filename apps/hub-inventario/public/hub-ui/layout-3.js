
    (function(){
      var nav = document.querySelector('.mobileBottomNav');
      if (!nav) return;
      var navItems = Array.from(nav.querySelectorAll('.mobileNavItem'));
      var sideMenuLinks = Array.from(document.querySelectorAll('.sideMenuLink'));
      var lastInventoryNavId = 'navCerea';
      var lastInventoryMenuId = 'menuGoInvCerea';
      var lastProductsMenuId = 'menuGoProductsRaw';
      function getInventoryView(){
        return document.getElementById('viewInventory');
      }
      function setActive(navId){
        navItems.forEach(function(btn){
          var isActive = btn.id === navId;
          btn.classList.toggle('is-active', isActive);
          btn.classList.toggle('active', isActive);
          if (isActive){
            btn.setAttribute('aria-current', 'page');
          } else {
            btn.removeAttribute('aria-current');
          }
        });
      }
      function setSideMenuActive(menuId){
        sideMenuLinks.forEach(function(btn){
          var isActive = btn.id === menuId;
          btn.classList.toggle('active', isActive);
          if (isActive){
            btn.setAttribute('aria-current', 'page');
            // Se il link è dentro un <details>, aprilo così l'utente vede subito dove si trova
            try{
              var det = (btn.closest && btn.closest('details.sideMenuSubmenu')) || null;
              if (det) det.open = true;
            }catch(_){ }
          } else {
            btn.removeAttribute('aria-current');
          }
        });
      }
      function getInventorySiteFromUI(){
        var pill = document.getElementById('pillInvWarehouse');
        var title = document.getElementById('invDetailTitle');
        var text = '';
        if (pill && pill.textContent) text = pill.textContent;
        if (!text && title && title.textContent) text = title.textContent;
        text = String(text || '').toLowerCase();
        if (text.indexOf('prisma') !== -1) return 'prisma';
        if (text.indexOf('conca') !== -1) return 'concamarise';
        if (text.indexOf('cerea') !== -1) return 'cerea';
        return '';
      }
      function getAnagMenuFromTitle(){
        var title = document.getElementById('anagHeaderTitle');
        var text = title && title.textContent ? title.textContent : '';
        text = String(text || '').toLowerCase();
        if (text.indexOf('imballaggi') !== -1) return 'menuGoProductsPack';
        if (text.indexOf('materie prime') !== -1) return 'menuGoProductsRaw';
        if (text.indexOf('associa') !== -1) return 'menuGoFinishedProducts';
        if (text.indexOf('finiti') !== -1) return 'menuGoFinishedProducts';
        if (text.indexOf('prodotti') !== -1) return lastProductsMenuId;
        if (text.indexOf('fornitori') !== -1) return 'menuGoSuppliers';
        return '';
      }
      function updateAnagRefreshVisibility(){
        var title = document.getElementById('anagHeaderTitle');
        var refreshBtn = document.getElementById('btnReloadAnag');
        if (!refreshBtn) return;
        var text = title && title.textContent ? title.textContent : '';
        text = String(text || '').toLowerCase();
        refreshBtn.style.display = text.indexOf('imballaggi') !== -1 ? 'none' : '';
      }
      function setActiveFromView(){
        var activeOverlay = document.querySelector('.view.modalOverlay.active');
        var activeView = activeOverlay || document.querySelector('#viewHome.view.active');
        if (!activeView) return;
        var viewId = activeView.id;
        if (viewId === 'viewFPCategories'){
          setSideMenuActive('menuGoFinishedCategories');
          return;
        }
        if (viewId === 'viewFinishedInventory'){
          setSideMenuActive('menuGoFinishedInventory');
          return;
        }
        if (viewId === 'viewInventory'){
          var inventoryView = getInventoryView();
          var inventorySite = (inventoryView && inventoryView.dataset.inventorySite) || getInventorySiteFromUI();
          if (inventorySite === 'prisma'){
            lastInventoryNavId = 'navPrisma';
            lastInventoryMenuId = 'menuGoInvPrisma';
          } else if (inventorySite === 'concamarise'){
            lastInventoryNavId = 'navConcamarise';
            lastInventoryMenuId = 'menuGoInvConcamarise';
          } else if (inventorySite === 'cerea'){
            lastInventoryNavId = 'navCerea';
            lastInventoryMenuId = 'menuGoInvCerea';
          }
          setActive(lastInventoryNavId);
          setSideMenuActive(lastInventoryMenuId);
          return;
        }
        var map = {
          viewHome: 'navHome',
          viewOcr: 'navOcr',
          viewMovements: 'navMovements'
        };
        if (map[viewId]){
          setActive(map[viewId]);
        }
        var sideMap = {
          viewHome: 'menuGoHome',
          viewOcr: 'menuGoOcr',
          viewMovements: 'menuGoMovements',
          viewFlows: 'menuGoFlows',
          viewSupplierInvoices: 'menuGoSupplierInvoices',
          viewDaneaDdt: 'menuGoDaneaDdt',
          viewRevenue: 'menuGoRevenue',
          viewCategories: 'menuGoCategories',
          viewTrash: 'menuGoTrash',
                    viewMoveInventory: 'menuGoMoveInventory',
          viewAnag: getAnagMenuFromTitle()
        };
        if (sideMap[viewId]){
          if (sideMap[viewId] === 'menuGoProductsPack' || sideMap[viewId] === 'menuGoProductsRaw'){
            lastProductsMenuId = sideMap[viewId];
          }
          setSideMenuActive(sideMap[viewId]);
        }
      }
      function setInventorySite(site){
        var inventoryView = getInventoryView();
        if (inventoryView){
          inventoryView.dataset.inventorySite = site;
        }
        if (site === 'prisma'){
          lastInventoryNavId = 'navPrisma';
          lastInventoryMenuId = 'menuGoInvPrisma';
        } else if (site === 'concamarise'){
          lastInventoryNavId = 'navConcamarise';
          lastInventoryMenuId = 'menuGoInvConcamarise';
        } else {
          lastInventoryNavId = 'navCerea';
          lastInventoryMenuId = 'menuGoInvCerea';
        }
        setActive(lastInventoryNavId);
        setSideMenuActive(lastInventoryMenuId);
      }
      function bindInventoryPickerClick(){
        document.addEventListener('click', function(event){
          var target = event.target;
          if (!target) return;
          if (target.closest && target.closest('#btnPickCerea')){
            setInventorySite('cerea');
            return;
          }
          if (target.closest && target.closest('#btnPickConcamarise')){
            setInventorySite('concamarise');
            return;
          }
          if (target.closest && target.closest('#btnPickPrisma')){
            setInventorySite('prisma');
            return;
          }
          if (target.closest && target.closest('#btnInvBackPicker')){
            setActive(lastInventoryNavId);
            setSideMenuActive(lastInventoryMenuId);
          }
        });
      }
      function bindNavShortcut(triggerId, navId, inventorySite){
        var trigger = document.getElementById(triggerId);
        if (!trigger) return;
        trigger.addEventListener('click', function(){
          if (inventorySite){
            setInventorySite(inventorySite);
            return;
          }
          setActive(navId);
          if (sideMenuLinks.length){
            var menuMap = {
              navHome: 'menuGoHome',
              navOcr: 'menuGoOcr',
              navMovements: 'menuGoMovements'
            };
            if (menuMap[navId]){
              setSideMenuActive(menuMap[navId]);
            }
          }
        });
      }
      navItems.forEach(function(btn){
        btn.addEventListener('click', function(){
          var targetId = btn.getAttribute('data-target');
          if (targetId){
            var target = document.getElementById(targetId);
            if (target){ target.click(); }
          }
          if (btn.getAttribute('data-view') === 'viewInventory'){
            lastInventoryNavId = btn.id;
            var site = btn.id === 'navPrisma' ? 'prisma' : (btn.id === 'navConcamarise' ? 'concamarise' : 'cerea');
            setInventorySite(site);
            return;
          }
          setActive(btn.id);
        });
      });
      sideMenuLinks.forEach(function(btn){
        btn.addEventListener('click', function(){
          if (btn.id === 'menuGoProductsRaw' || btn.id === 'menuGoProductsPack'){
            lastProductsMenuId = btn.id;
          }
        });
      });
      var quickMenuBtn = document.getElementById('menuGoQuick');
      if (quickMenuBtn){
        quickMenuBtn.addEventListener('click', function(){
          window.location.href = 'index.html';
        });
      }
      bindNavShortcut('menuGoHome', 'navHome');
      bindNavShortcut('btnGoOcr', 'navOcr');
      bindNavShortcut('menuGoOcr', 'navOcr');
      bindNavShortcut('menuGoMovements', 'navMovements');
      bindNavShortcut('menuGoInvCerea', 'navCerea', 'cerea');
      bindNavShortcut('menuGoInvConcamarise', 'navConcamarise', 'concamarise');
      bindNavShortcut('menuGoInvPrisma', 'navPrisma', 'prisma');
      bindNavShortcut('btnGoInvCerea', 'navCerea', 'cerea');
      bindNavShortcut('btnGoInvConcamarise', 'navConcamarise', 'concamarise');

      function attachPressFeedback(btn){
        var pressTimer;
        function clearPress(){
          if (pressTimer){
            clearTimeout(pressTimer);
            pressTimer = null;
          }
          btn.classList.remove('is-pressed');
        }
        function setPress(){
          btn.classList.add('is-pressed');
          if (pressTimer) clearTimeout(pressTimer);
          pressTimer = setTimeout(function(){
            btn.classList.remove('is-pressed');
            pressTimer = null;
          }, 140);
        }
        if ('PointerEvent' in window){
          btn.addEventListener('pointerdown', setPress, { passive: true });
          btn.addEventListener('pointerup', clearPress);
          btn.addEventListener('pointerleave', clearPress);
          btn.addEventListener('pointercancel', clearPress);
        } else {
          btn.addEventListener('touchstart', setPress, { passive: true });
          btn.addEventListener('touchend', clearPress);
          btn.addEventListener('touchcancel', clearPress);
        }
        btn.addEventListener('blur', clearPress);
      }
      navItems.forEach(attachPressFeedback);
      function observeViews(){
        document.querySelectorAll('.view').forEach(function(view){
          if (view.dataset.navObserved) return;
          view.dataset.navObserved = '1';
          observer.observe(view, { attributes: true, attributeFilter: ['class'] });
        });
      }
      function observeInventoryLabels(){
        var pill = document.getElementById('pillInvWarehouse');
        var title = document.getElementById('invDetailTitle');
        [pill, title].forEach(function(el){
          if (!el || el.dataset.navObserved) return;
          el.dataset.navObserved = '1';
          observer.observe(el, { childList: true, subtree: true, characterData: true });
        });
      }
      function observeAnagHeader(){
        var title = document.getElementById('anagHeaderTitle');
        if (!title || title.dataset.navObserved) return;
        title.dataset.navObserved = '1';
        observer.observe(title, { childList: true, subtree: true, characterData: true });
      }
      var observer = new MutationObserver(function(){
        observeViews();
        observeInventoryLabels();
        observeAnagHeader();
        updateAnagRefreshVisibility();
        setActiveFromView();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      observeViews();
      observeInventoryLabels();
      observeAnagHeader();
      updateAnagRefreshVisibility();
      bindInventoryPickerClick();
      setActiveFromView();
    })();
  