import { APP_STORE_ID } from '@/lib/brand';

const APP_STORE_URL = `https://apps.apple.com/app/id${APP_STORE_ID}`;

// For website visitors only (hidden inside the app, see .get-app in globals.css).
export function GetAppLink() {
  return (
    <p className="get-app">
      <a href={APP_STORE_URL}>Get the TennisCuts iPhone app</a>
    </p>
  );
}

// Opens the App Store's review box for TennisCuts.
export function RateAppLink() {
  return <a href={`${APP_STORE_URL}?action=write-review`}>Rate TennisCuts</a>;
}
