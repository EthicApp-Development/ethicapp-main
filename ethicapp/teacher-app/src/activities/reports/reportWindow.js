// The reports page's downloads open in a new tab without an opener, as the
// AngularJS page opened them (#1580), behind one object so tests can watch
// them.
export const reportWindow = {
  open(href) {
    window.open(href, '_blank', 'noopener');
  }
};
