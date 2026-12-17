// Service Worker — Excalibur Campo OS v2
const CACHE = 'excalibur-v1786900000';
const OWN = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './icon-maskable-192.png', './icon-maskable-512.png'];

self.addEventListener('install', function(e) {
  e.waitUntil(
    caches.open(CACHE).then(function(cache) {
      return Promise.allSettled(
        OWN.map(function(url) {
          return cache.add(url).catch(function(err) {
            console.warn('[SW] pre-cache falhou:', url);
          });
        })
      );
    }).then(function() { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function(e) {
  e.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(
        keys.filter(function(k) { return k !== CACHE; })
            .map(function(k) { return caches.delete(k); })
      );
    }).then(function() { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function(e) {
  if (e.request.method !== 'GET') return; // POST/PATCH/DELETE passam direto

  var url = e.request.url;

  // Supabase: rede direta; camada JS cuida do offline via IndexedDB
  // (inclui /auth/v1: tokens e login nunca passam pelo cache do SW)
  if (url.indexOf('supabase.co') !== -1 || url.indexOf('/auth/v1') !== -1) return;

  // ViaCEP (consulta de endereço): sempre rede direta, nunca cacheada nem interceptada
  if (url.indexOf('viacep.com.br') !== -1) return;

  // BrasilAPI (consulta de CNPJ): sempre rede direta, nunca cacheada nem interceptada
  if (url.indexOf('brasilapi.com.br') !== -1) return;

  // Navegação (index.html): network-first com timeout, fallback cache
  // → pega atualizações quando online, carrega instantâneo offline
  if (e.request.mode === 'navigate' || e.request.destination === 'document') {
    e.respondWith(
      Promise.race([
        fetch(e.request).then(function(resp) {
          if (resp && resp.status === 200) {
            var clone = resp.clone();
            caches.open(CACHE).then(function(c) { c.put('./index.html', clone); });
          }
          return resp;
        }),
        new Promise(function(_, reject) { setTimeout(reject, 4000, new Error('timeout')); })
      ]).catch(function() {
        return caches.match('./index.html').then(function(c) {
          return c || caches.match('./');
        });
      })
    );
    return;
  }

  // Assets (CSS/fontes/imagens): cache-first, popula no primeiro acesso online
  e.respondWith(
    caches.match(e.request).then(function(cached) {
      if (cached) return cached;
      return fetch(e.request).then(function(response) {
        if (response && response.status === 200 &&
            (response.type === 'basic' || response.type === 'cors')) {
          var clone = response.clone();
          caches.open(CACHE).then(function(c) { c.put(e.request, clone); }).catch(function(){});
        }
        return response;
      }).catch(function() {
        return new Response('', { status: 503, statusText: 'Offline' });
      });
    })
  );
});


// ── Notificações push (Web Push) ──
function avisarClientes(msg) {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list) {
    list.forEach(function(c) { try { c.postMessage(msg); } catch (e) {} });
    return list;
  });
}

self.addEventListener('push', function(e) {
  var d = null;
  try { d = e.data ? e.data.json() : null; } catch (err) { d = null; }
  if (!d || typeof d !== 'object') d = {};
  function txt(v) { return (typeof v === 'string' && v.trim()) ? v.trim() : ''; }
  var titulo = txt(d.titulo) || 'Excalibur Campo OS';
  var corpo = txt(d.corpo) || 'Você tem um novo aviso.';
  var tag = d.tag ? String(d.tag) : (d.aviso_id ? String(d.aviso_id) : undefined);
  var opts = {
    body: corpo,
    icon: './icon-192.png',
    badge: './icon-192.png',
    data: { os_id: d.os_id || null, equipamento_id: d.equipamento_id || null, tipo: d.tipo || null, aviso_id: d.aviso_id || null }
  };
  if (tag) opts.tag = tag;
  e.waitUntil(
    self.registration.showNotification(titulo, opts).then(function() {
      return avisarClientes({ tipo: 'aviso-recebido' });
    })
  );
});

self.addEventListener('notificationclick', function(e) {
  e.notification.close();
  var data = e.notification.data || {};
  var msg = { tipo: 'abrir-aviso', os_id: data.os_id || null, equipamento_id: data.equipamento_id || null, aviso_tipo: data.tipo || null, aviso_id: data.aviso_id || null };
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url && c.url.indexOf(self.registration.scope) === 0 && 'focus' in c) {
          return c.focus().then(function(f) { try { (f || c).postMessage(msg); } catch (err) {} });
        }
      }
      var q = [];
      if (msg.os_id) q.push('av_os=' + encodeURIComponent(msg.os_id));
      if (msg.equipamento_id) q.push('av_eq=' + encodeURIComponent(msg.equipamento_id));
      if (msg.aviso_id) q.push('av_id=' + encodeURIComponent(msg.aviso_id));
      if (msg.aviso_tipo) q.push('av_tipo=' + encodeURIComponent(msg.aviso_tipo));
      if (!q.length) q.push('av_tipo=aviso');
      return self.clients.openWindow(self.registration.scope + '?' + q.join('&'));
    })
  );
});

// Best effort: a inscrição foi renovada/invalidada pelo navegador
self.addEventListener('pushsubscriptionchange', function(e) {
  e.waitUntil(
    Promise.resolve().then(function() {
      var old = e.oldSubscription;
      if (old && old.options && self.registration.pushManager) {
        return self.registration.pushManager.subscribe(old.options).catch(function() {});
      }
    }).then(function() { return avisarClientes({ tipo: 'push-resync' }); })
  );
});
