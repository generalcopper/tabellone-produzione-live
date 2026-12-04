
(function(){
    function supportsES6(){
      try {
        new Function("const a=1; let b=2; return (x)=>x+1;");
        return true;
      } catch (e) { return false; }
    }

    function showOldBrowserMessage(){
      try {
        var msg = document.createElement('div');
        msg.setAttribute('style',
          'position:fixed; inset:0; display:flex; align-items:center; justify-content:center; padding:16px; ' +
          'background:#111; color:#fff; font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial; z-index:99999; text-align:center;');
        msg.innerHTML =
          '<div style="max-width:560px;">' +
            '<div style="font-size:18px; font-weight:700; margin-bottom:10px;">Browser troppo vecchio</div>' +
            '<div style="opacity:.9; line-height:1.4;">Questa app richiede un browser moderno (ES6). ' +
              'Aggiorna iOS/Safari oppure apri con un browser aggiornato.</div>' +
          '</div>';
        document.body.appendChild(msg);
      } catch (_) {}
    }

    if (!supportsES6()){
      showOldBrowserMessage();
      return;
    }

    var scripts = []; // disabled: avoid conflicts with modular Firebase

    function loadScript(url, cb){
      if (!url) return cb();
      var s = document.createElement('script');
      s.src = url;
      s.async = false;
      s.onload = function(){ cb(); };
      s.onerror = function(){
        try { console.warn("Script non caricato:", url); } catch(e) {}
        cb();
      };
      document.head.appendChild(s);
    }

    function loadAll(i){
      if (i >= scripts.length) return startMain();
      loadScript(scripts[i], function(){ loadAll(i+1); });
    }

    function setupInventoryModalOverrides(){
      var attempts = 0;
      function applyOverrides(){
        var view = document.getElementById("viewInventory");
        var invPicker = document.getElementById("invPicker");
        var invDetail = document.getElementById("invDetail");
        var backPicker = document.getElementById("btnInvBackPicker");
        var backBtn = document.getElementById("btnBackInv");
        if (!view || !invDetail || !backBtn){
          if (attempts++ < 60) return setTimeout(applyOverrides, 100);
          return;
        }
        if (invPicker && invPicker.parentNode){
          invPicker.parentNode.removeChild(invPicker);
        }
        if (backPicker && backPicker.parentNode){
          backPicker.parentNode.removeChild(backPicker);
        }
        invDetail.style.display = "";
        backBtn.addEventListener("click", function(event){
          event.preventDefault();
          event.stopImmediatePropagation();
          if (window.__HUB && typeof window.__HUB.setView === "function"){
            window.__HUB.setView("home");
          } else {
            view.classList.remove("active");
            var home = document.getElementById("viewHome");
            if (home) home.classList.add("active");
          }
        }, true);
      }
      applyOverrides();
    }

    function scheduleHomeRevenueRefresh(){
      var cockpit = document.getElementById("homeRevenueCockpit");
      var homeView = document.getElementById("viewHome");
      if (!cockpit || !homeView) return;

      function refresh(){
        try{
          if (window.HubRevenue && typeof window.HubRevenue.renderHomeCockpit === "function"){
            window.HubRevenue.renderHomeCockpit();
          }
        }catch(e){}
      }

      var observer = new MutationObserver(function(){
        if (homeView.classList.contains("active")) refresh();
      });
      observer.observe(homeView, { attributes: true, attributeFilter: ["class"] });

      window.addEventListener("HubInvReady", refresh);
      document.addEventListener("visibilitychange", function(){
        if (!document.hidden) refresh();
      });

      var attempts = 0;
      var timer = setInterval(function(){
        attempts += 1;
        refresh();
        if ((window.HubRevenue && typeof window.HubRevenue.renderHomeCockpit === "function") || attempts > 20){
          clearInterval(timer);
        }
      }, 500);
    }

    function startMain(){
      var s = document.createElement("script");
      s.type = "module";
      // cache-bust
      // cache-bust
      s.src = "./hub_app.js?v=20261204_danea_source";
      s.onload = function(){
        try{ setupInventoryModalOverrides(); }catch(e){}
        try{ scheduleHomeRevenueRefresh(); }catch(e){}
      };
      s.onerror = function(){
        window.HubInventoryStartup.set("error", "Non riesco a caricare l’inventario. Controlla la connessione e premi Riprova.");
      };
      document.head.appendChild(s);
    }

    loadAll(0);
  })();
  
