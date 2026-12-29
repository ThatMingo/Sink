/** Whether this browser can show system notifications, and what the person allowed (moved out of the store). */
export function detectNotificationSupport(): 'granted' | 'denied' | 'default' | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  // Browsers block Notification API in insecure HTTP contexts (except localhost)
  if (window.isSecureContext === false) {
    return 'unsupported';
  }
  return Notification.permission;
}
