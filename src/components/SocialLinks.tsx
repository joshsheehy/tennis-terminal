export default function SocialLinks() {
  return (
    <span className="social-links">
      <a href="https://x.com/tenniscutsapp" target="_blank" rel="noopener noreferrer" aria-label="TennisCuts on X">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
      </a>
      <a href="https://www.instagram.com/tenniscutsapp/" target="_blank" rel="noopener noreferrer" aria-label="TennisCuts on Instagram">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.3" cy="6.7" r="1.3" fill="currentColor" stroke="none" />
        </svg>
      </a>
    </span>
  );
}
