(function registerOfflineCache() {
  'use strict';

  if (!('serviceWorker' in navigator)) return;
  if (!/^https?:$/.test(window.location.protocol)) return;

  const toast = document.getElementById('update-toast');
  const applyButton = document.getElementById('update-apply');
  const dismissButton = document.getElementById('update-dismiss');
  const CHECK_INTERVAL_MS = 30 * 60 * 1000;

  let pendingRegistration = null;
  let reloading = false;
  let controlled = Boolean(navigator.serviceWorker.controller);

  function showUpdateToast(registration) {
    pendingRegistration = registration;
    if (!toast) return;
    toast.hidden = false;
  }

  function applyUpdate() {
    if (reloading) return;
    if (!pendingRegistration || !pendingRegistration.waiting) {
      window.location.reload();
      return;
    }
    pendingRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
  }

  function watchInstalling(registration) {
    const installing = registration.installing;
    if (!installing) return;
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed' && navigator.serviceWorker.controller) {
        showUpdateToast(registration);
      }
    });
  }

  navigator.serviceWorker.register('sw.js', { scope: './' }).then((registration) => {
    if (registration.waiting && navigator.serviceWorker.controller) showUpdateToast(registration);
    watchInstalling(registration);
    registration.addEventListener('updatefound', () => watchInstalling(registration));

    const checkForUpdate = () => {
      registration.update().catch(() => {});
    };
    window.setInterval(checkForUpdate, CHECK_INTERVAL_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkForUpdate();
      // 用户切走时静默完成更新，回来即是新版本。
      else if (!toast || !toast.hidden) applyUpdate();
    });
  }).catch(() => {
    // 不支持或注册失败时游戏照常运行，只是没有离线缓存。
  });

  if (applyButton) applyButton.addEventListener('click', applyUpdate);
  if (dismissButton) {
    dismissButton.addEventListener('click', () => {
      if (toast) toast.hidden = true;
    });
  }

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!controlled) {
      controlled = true;
      return;
    }
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
})();
