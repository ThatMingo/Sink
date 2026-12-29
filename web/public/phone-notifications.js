self.addEventListener('push', (event) => {
  let alert;
  try {
    alert = event.data?.json();
  } catch {
    return;
  }
  if (
    !alert ||
    typeof alert.title !== 'string' ||
    typeof alert.sessionId !== 'string' ||
    typeof alert.tag !== 'string'
  )
    return;
  event.waitUntil(
    self.registration.showNotification(alert.title, {
      tag: alert.tag,
      icon: '/icons/sink-192.png',
      data: { sessionId: alert.sessionId },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const sessionId = event.notification.data?.sessionId;
  if (typeof sessionId !== 'string') return;
  const url = new URL('/', self.location.origin);
  url.searchParams.set('phone-session', sessionId);
  event.waitUntil(self.clients.openWindow(url.href));
});
