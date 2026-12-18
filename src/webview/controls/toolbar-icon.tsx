type ToolbarIconName =
  | 'image'
  | 'rounded'
  | 'sticky'
  | 'group'
  | 'pen'
  | 'magnet'
  | 'select'
  | 'undo'
  | 'redo'
  | 'json'
  | 'legend'
  | 'duster'
  | 'settings'
  | 'copy-context'
  | 'heart'
  | 'save'
  | 'folder'
  | 'plus'
  | 'help'
  | 'comment';
function AiBadge() {
  return <path d="m12 21 2.5-7 2.5 7M13 19h3M19 14h3M20.5 14v7M19 21h3" />;
}
export function ToolbarIcon({ name }: { name: ToolbarIconName }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    'aria-hidden': true,
  } as const;
  switch (name) {
    case 'image':
      return (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="8" cy="8" r="2" />
          <path d="m3 18 6-6 4 4 3-3 5 5" />
        </svg>
      );
    case 'rounded':
      return (
        <svg {...common}>
          <rect x="3" y="3" width="18" height="18" rx="6" />
        </svg>
      );
    case 'group':
      return (
        <svg {...common}>
          <rect
            x="3"
            y="4"
            width="18"
            height="16"
            rx="3"
            strokeDasharray="0 4"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'sticky':
      return (
        <svg {...common}>
          <path d="M4 4h16v11l-5 5H4V4Z" />
          <path d="M15 20v-5h5" />
        </svg>
      );
    case 'pen':
      return (
        <svg {...common}>
          <path d="m16 3 5 5-12 12-6 1 1-6Z M13 6l5 5" />
        </svg>
      );
    case 'select':
      return (
        <svg {...common}>
          <path d="m6 3 11 11-5 .5 3 5-2.5 1.5-3-5-3 4.5L6 3Z" />
        </svg>
      );
    case 'undo':
      return (
        <svg {...common}>
          <path d="M9 7 4 12l5 5" />
          <path d="M5 12h8a6 6 0 0 1 6 6" />
        </svg>
      );
    case 'redo':
      return (
        <svg {...common}>
          <path d="m15 7 5 5-5 5" />
          <path d="M19 12h-8a6 6 0 0 0-6 6" />
        </svg>
      );
    case 'duster':
      return (
        <svg {...common}>
          <path d="m14 10 6-7a1.4 1.4 0 0 1 2 2l-7 6M13 9l3 3-7 9-7-7Z" />
          <path d="m5 15 6-4M7 18l6-6M10 20l4-6" />
        </svg>
      );
    case 'magnet':
      return (
        <svg {...common}>
          <path d="M5 3v10a7 7 0 0 0 14 0V3h-5v10a2 2 0 0 1-4 0V3Z" />
          <path d="M5 7h5M14 7h5" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...common}>
          <path d="m10 3-.5 3-2 1-3-.5-2 3 2.5 2v2L2.5 15l2 3 3-.5 2 1 .5 3h4l.5-3 2-1 3 .5 2-3-2.5-1.5v-2l2.5-2-2-3-3 .5-2-1L14 3Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      );
    case 'copy-context':
      return (
        <svg {...common}>
          <path d="M7 17H3V3h11v3" />
          <path d="M18 11V7H7v14h3" />
          <AiBadge />
        </svg>
      );
    case 'heart':
      return (
        <svg {...common}>
          <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" />
        </svg>
      );
    case 'save':
      return (
        <svg {...common}>
          <path d="M4 3h13l4 4v14H3V3Z" />
          <path d="M7 3v6h10V3M7 21v-8h10v8" />
        </svg>
      );
    case 'folder':
      return (
        <svg {...common}>
          <path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z" />
          <path d="M3 9h18" />
        </svg>
      );
    case 'plus':
      return (
        <svg {...common}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case 'help':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M9.8 9a2.3 2.3 0 1 1 3.8 1.7c-1.1 1-1.6 1.3-1.6 2.8M12 17h.01" />
        </svg>
      );
    case 'comment':
      return (
        <svg {...common}>
          <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-6 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
        </svg>
      );
    case 'json':
      return (
        <svg {...common}>
          <path d="m9 5-5 7 5 7M15 5l5 7-5 7M13 3l-2 18" />
        </svg>
      );
    case 'legend':
      return (
        <svg {...common}>
          <path d="M4 5h16M4 12h16M4 19h16" />
          <circle cx="7" cy="5" r="1.5" />
          <circle cx="7" cy="12" r="1.5" />
          <circle cx="7" cy="19" r="1.5" />
        </svg>
      );
  }
}
