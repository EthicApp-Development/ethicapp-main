import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { useInstitutionMetadata } from '../../hooks/useInstitutionMetadata';

const ETHICAPP_LOGO_SRC = '/images/logos/ethicapp-logo.svg';

function AuthLayout({ title, subtitle = '', children, footer = null, wide = false }) {
  const { name: institutionName } = useInstitutionMetadata();

  return (
    <main className="auth-page">
      <div className={wide ? 'auth-shell auth-shell-wide' : 'auth-shell'}>
        <section className="auth-card">
          <div className="auth-card-body">
            <header className="auth-header">
              <Link to="https://www.ethicapp.info" target="_blank" className="auth-logo-link">
                <img
                  src={ETHICAPP_LOGO_SRC}
                  alt="EthicApp"
                  className="auth-logo-img"
                />
              </Link>

              {institutionName ? (
                <p className="auth-institution-name">{institutionName}</p>
              ) : null}

              <h1 className="auth-title">{title}</h1>

              {subtitle ? (
                <p className="auth-subtitle">{subtitle}</p>
              ) : null}
            </header>

            {children}

            {footer ? (
              <>
                <hr className="auth-divider" />
                <div className="auth-footer">{footer}</div>
              </>
            ) : null}
          </div>
        </section>
      </div>
    </main>
  );
}

AuthLayout.propTypes = {
  title: PropTypes.string.isRequired,
  subtitle: PropTypes.string,
  children: PropTypes.node.isRequired,
  footer: PropTypes.node,
  // A wider card, for a page that shows a legal text to read.
  wide: PropTypes.bool
};

export default AuthLayout;
