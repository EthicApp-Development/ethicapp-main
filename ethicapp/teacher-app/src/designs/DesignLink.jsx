import { Link } from 'react-router';

/**
 * A link to a target of designLinks.js: a router link for a React page, a
 * plain link (a full navigation) for an AngularJS one. Other props go to the
 * anchor.
 */
export default function DesignLink({ target, children, ...props }) {
  if (target.kind === 'react') {
    return <Link to={target.to} {...props}>{children}</Link>;
  }
  return <a href={target.href} {...props}>{children}</a>;
}
