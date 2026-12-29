// What the AngularJS helpers use of the `linq` package, for the teacher app,
// which does not install it (#1526). vite.config.js resolves `linq` here
// (HELPER_PACKAGE_SHIMS). Only helpers/dashboard-data-joiners.js imports it,
// for one call:
//
//     Enumerable.from(rows).groupBy(keyOf, elementOf, resultOf).toArray()
//
// As in linq 4, groups come in the order their key first appears, keys are
// compared with `===` (a Map's SameValueZero, which differs only for NaN), and
// `resultOf(key, group)` gets each group as a sequence with `toArray()`.
// Anything else of linq is missing on purpose: a helper that starts using it
// fails its tests here, and then the shim grows or the app installs linq.

function sequence(values) {
  return Object.freeze({
    groupBy(keyOf, elementOf = (value) => value, resultOf = (key, group) => group) {
      const groups = new Map();
      values.forEach((value) => {
        const key = keyOf(value);
        if (!groups.has(key)) {
          groups.set(key, []);
        }
        groups.get(key).push(elementOf(value));
      });
      return sequence(Array.from(groups, ([key, members]) => resultOf(key, sequence(members))));
    },

    toArray() {
      return [...values];
    }
  });
}

const Enumerable = Object.freeze({
  from: (source) => sequence(Array.from(source ?? []))
});

export default Enumerable;
