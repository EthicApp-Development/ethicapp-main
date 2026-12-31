import { Link } from 'react-router';

/**
 * A router link to a target of designLinks.js. Other props go to the anchor.
 */
export default function DesignLink({ target, children, ...props }) {
  return <Link to={target.to} {...props}>{children}</Link>;
}
