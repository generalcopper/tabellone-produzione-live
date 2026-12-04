
/* =====================================================================
   Dashboard premium patch — runtime helpers
     1) Sincronizza body.dashboard-active con #viewHome.active
        (per attivare le regole CSS desktop "full-page, no-scroll")
     2) Arricchisce il grafico andamento con un'area gradiente sotto
        la linea (defs + path), aggiornata ad ogni redraw via MO.
   ===================================================================== */
(function(){
  'use strict';

  // -------- 1. Body class sync --------
  function syncDashboardClass(){
    try{
      var view = document.getElementById('viewHome');
      if (!view) return;
      document.body.classList.toggle('dashboard-active', view.classList.contains('active'));
    }catch(_){}
  }

  // -------- 2. Trend chart enhancement --------
  function enhanceTrendChart(){
    var svg = document.getElementById('invTrendChart');
    if (!svg) return;
    var line = svg.querySelector('path.trendLine');
    if (!line) return;
    var d = line.getAttribute('d');
    if (!d) return;

    var ns = 'http://www.w3.org/2000/svg';

    // viewBox -> H
    var vbAttr = svg.getAttribute('viewBox') || '0 0 480 180';
    var vb = vbAttr.split(/\s+/).map(parseFloat);
    var W = vb[2] || 480;
    var H = vb[3] || 180;

    // Primo X dal comando "M ..."
    var m = d.match(/^\s*M\s*([-\d.]+)\s+([-\d.]+)/);
    if (!m) return;
    var firstX = parseFloat(m[1]);

    // Ultimo X — uso il trendDot finale
    var dot = svg.querySelector('circle.trendDot:not(.trendDotFocus)');
    var lastX = (dot && isFinite(parseFloat(dot.getAttribute('cx'))))
      ? parseFloat(dot.getAttribute('cx'))
      : null;
    if (lastX == null){
      try{
        var bb = line.getBBox();
        lastX = bb.x + bb.width;
      }catch(_){
        lastX = W;
      }
    }

    // Path chiuso che scende fino al fondo
    var bottomY = H;
    var areaD = d
      + ' L ' + lastX.toFixed(2) + ' ' + bottomY
      + ' L ' + firstX.toFixed(2) + ' ' + bottomY
      + ' Z';

    // Defs (gradient)
    var defs = svg.querySelector('defs#trendDefs');
    if (!defs){
      defs = document.createElementNS(ns, 'defs');
      defs.id = 'trendDefs';
      var lg = document.createElementNS(ns, 'linearGradient');
      lg.setAttribute('id', 'trendAreaGradient');
      lg.setAttribute('x1', '0');
      lg.setAttribute('y1', '0');
      lg.setAttribute('x2', '0');
      lg.setAttribute('y2', '1');
      var s1 = document.createElementNS(ns, 'stop');
      s1.setAttribute('offset', '0%');
      s1.setAttribute('stop-color', '#1c6fe6');
      s1.setAttribute('stop-opacity', '0.30');
      var s2 = document.createElementNS(ns, 'stop');
      s2.setAttribute('offset', '55%');
      s2.setAttribute('stop-color', '#1c6fe6');
      s2.setAttribute('stop-opacity', '0.08');
      var s3 = document.createElementNS(ns, 'stop');
      s3.setAttribute('offset', '100%');
      s3.setAttribute('stop-color', '#1c6fe6');
      s3.setAttribute('stop-opacity', '0');
      lg.appendChild(s1);
      lg.appendChild(s2);
      lg.appendChild(s3);
      defs.appendChild(lg);
      svg.insertBefore(defs, svg.firstChild);
    }

    // Area path — inserita prima della linea per essere disegnata sotto
    var area = svg.querySelector('path.trendArea');
    if (!area){
      area = document.createElementNS(ns, 'path');
      area.setAttribute('class', 'trendArea');
      area.setAttribute('fill', 'url(#trendAreaGradient)');
      line.parentNode.insertBefore(area, line);
    }
    area.setAttribute('d', areaD);
  }

  var enhancePending = false;
  function scheduleEnhance(){
    if (enhancePending) return;
    enhancePending = true;
    requestAnimationFrame(function(){
      enhancePending = false;
      try { enhanceTrendChart(); } catch(_){}
    });
  }

  // -------- 3. Setup --------
  var viewObserved = false;
  var svgObserved = false;

  function init(){
    if (!viewObserved){
      var view = document.getElementById('viewHome');
      if (view){
        try{
          var moView = new MutationObserver(syncDashboardClass);
          moView.observe(view, { attributes: true, attributeFilter: ['class'] });
          syncDashboardClass();
          viewObserved = true;
        }catch(_){}
      }
    }
    if (!svgObserved){
      var svg = document.getElementById('invTrendChart');
      if (svg){
        try{
          var moSvg = new MutationObserver(scheduleEnhance);
          moSvg.observe(svg, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['d', 'cx', 'cy']
          });
          // Anche se ancora vuoto, primo tentativo
          enhanceTrendChart();
          svgObserved = true;
        }catch(_){}
      }
    }
    if (!viewObserved || !svgObserved){
      setTimeout(init, 300);
    }
  }

  if (document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 50);
  }
})();
