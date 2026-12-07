import { useEffect } from 'react';

/**
 * AUD-U13: Sovereign ERP Keyboard Shortcuts Hook
 * Provides power-user productivity keyboard controls for supervisors and auditors.
 * 
 * Shortcuts:
 *   '/'      -> Focus global audit search input
 *   'r'/'R'  -> Trigger instant query refetch / data refresh
 *   'Escape' -> Close open modals or clear focused element
 *   '1'      -> Switch to General Events Tab
 *   '2'      -> Switch to Orders & Sales Audit Tab
 */
export function useAuditShortcuts({
  onRefresh,
  onCloseModal,
  onSwitchTab,
  isModalOpen = false,
  enabled = true
} = {}) {
  useEffect(() => {
    if (!enabled) return;

    function handleKeyDown(event) {
      const target = event.target;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      // Escape always operates, even inside inputs
      if (event.key === 'Escape') {
        if (isModalOpen && typeof onCloseModal === 'function') {
          event.preventDefault();
          onCloseModal();
          return;
        }
        if (isInput) {
          target.blur();
          return;
        }
      }

      // Ignore all other shortcuts while user is actively typing
      if (isInput) return;

      // Do not trigger if any modifier key like Ctrl/Meta/Alt is pressed
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      switch (event.key) {
        case '/': {
          event.preventDefault();
          const searchInput = document.querySelector('.audit-search-input__field');
          if (searchInput) {
            searchInput.focus();
            searchInput.select();
          }
          break;
        }

        case 'r':
        case 'R': {
          if (typeof onRefresh === 'function') {
            event.preventDefault();
            onRefresh();
          }
          break;
        }

        case '1': {
          if (typeof onSwitchTab === 'function') {
            event.preventDefault();
            onSwitchTab('events');
          }
          break;
        }

        case '2': {
          if (typeof onSwitchTab === 'function') {
            event.preventDefault();
            onSwitchTab('orders');
          }
          break;
        }

        default:
          break;
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled, onRefresh, onCloseModal, onSwitchTab, isModalOpen]);
}

export default useAuditShortcuts;
