// Usage data (app_plan.md §10 point 5, §10a): anonymous events, no cookies, no user ID.
// Nothing is sent while APP_SETTINGS.events.endpoint is null; the events are then only
// written to the browser console, so that they can be checked during development.

export function sendEvent(name, data = {}) {
  const endpoint = window.APP_SETTINGS.events.endpoint;
  // Every event carries the language of the app (the questions must mean the same in every
  // language; app_plan.md §27).
  const event = { event: name, time: new Date().toISOString().slice(0, 10),
                  lang: window.APP_SETTINGS.language, ...data };
  // The demo for reviewers (index.html?demo) never sends anything.
  if (endpoint === null || window.APP_SETTINGS.demo === true) {
    console.debug("event (not sent):", event);
    return;
  }
  // sendBeacon also works while the page is being closed.
  navigator.sendBeacon(endpoint, JSON.stringify(event));
}
