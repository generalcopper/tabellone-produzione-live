
      (function(){
        var panel = document.getElementById('inventoryStartupStatus');
        var text = document.getElementById('inventoryStartupText');
        var login = document.getElementById('btnLoginGoogle');
        var retry = document.getElementById('btnInventoryRetry');
        var timer;
        var retryAction = function(){ location.reload(); };
        function set(phase, message){
          clearTimeout(timer);
          panel.dataset.phase = phase;
          panel.hidden = phase === 'ready';
          text.textContent = message;
          login.hidden = phase !== 'signed_out';
          retry.hidden = phase !== 'error' && phase !== 'offline';
        }
        window.HubInventoryStartup = {
          set: set,
          onRetry: function(action){ retryAction = action; },
          retry: function(){ retryAction(); }
        };
        retry.addEventListener('click', function(){ retryAction(); });
        timer = setTimeout(function(){
          set('error', 'L’inventario non riesce ad avviarsi. Controlla la connessione e premi Riprova.');
        }, 12000);
      })();
    