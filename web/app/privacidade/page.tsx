import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy policy" };

/**
 * Public policy of the Google Agenda integration. It sits outside the login because
 * the Google consent screen requires an open link to it.
 */
export default function PrivacidadePage() {
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-6 py-12 text-sm leading-relaxed text-fg-dim">
      <h1 className="text-xl font-medium text-fg">Privacy policy</h1>
      <p>
        This panel is an internal tool. The Google Calendar integration exists so that
        the account owner can view and organize their own appointments inside the panel.
      </p>
      <h2 className="pt-2 font-medium text-fg">What we access</h2>
      <p>
        The list of your calendars and their events, including title, time, location, description,
        guests and video call link. Also the account email, to show which account is
        connected.
      </p>
      <h2 className="pt-2 font-medium text-fg">How we use it</h2>
      <p>
        To show the calendar in the panel and to create, change or delete events when the account owner
        asks. No event is copied to a database: each read fetches the data from Google
        on the spot. The server only keeps the access permission, in a protected file.
      </p>
      <h2 className="pt-2 font-medium text-fg">Sharing</h2>
      <p>
        The data is not sold, shared with third parties or used for advertising. The use
        of information received from Google APIs follows the Google API Services User Data
        Policy, including the Limited Use requirements.
      </p>
      <h2 className="pt-2 font-medium text-fg">How to revoke</h2>
      <p>
        At any time with the “Disconnect” button next to the connected Google account on the calendar screen, which deletes the stored
        permission, or at myaccount.google.com/permissions.
      </p>
    </main>
  );
}
