import PropTypes from 'prop-types';
import { Badge, Button } from 'react-bootstrap';

import { useI18n } from '../../app/providers.jsx';
import { setTestAccount } from '../../api/usersApi.js';
import { describeTestAccountError } from './testAccount.js';

// Whether a student or teacher account is a test account (#1335), and the
// action that marks or unmarks it after the step-up confirmation. The
// scheduled student anonymization skips test accounts; forgetting the
// account from the console still works. `accountName` and `email` come from
// the account as last loaded.
//
// Reports the outcome through onChanged(isTestAccount) or
// onError(message, { changed }), where `changed` says the account changed
// meanwhile and should be reloaded. With `canChange` false the panel only
// shows the mark.
function TestAccountPanel({
  userId,
  accountName,
  email,
  isTestAccount,
  canChange,
  requestConfirmation,
  onChanged,
  onError
}) {
  const { t } = useI18n();
  const nextValue = !isTestAccount;
  const confirmKey = nextValue ? 'mark' : 'unmark';

  async function onClick() {
    try {
      const outcome = await requestConfirmation({
        title: t(`pages.userShow.testAccount.confirm.${confirmKey}.title`),
        description: t(`pages.userShow.testAccount.confirm.${confirmKey}.body`, { name: accountName, email }),
        confirmLabel: t(`pages.userShow.testAccount.confirm.${confirmKey}.confirm`),
        action: (stepUp) => setTestAccount(userId, { ...stepUp, is_test_account: nextValue })
      });

      if (outcome.confirmed) {
        await onChanged(outcome.result?.isTestAccount ?? nextValue);
      }
    } catch (requestError) {
      const { message, changed } = describeTestAccountError(requestError, t);
      await onError(message, { changed });
    }
  }

  return (
    <section className="mt-4" aria-labelledby="test-account-heading" data-testid="test-account-panel">
      <h2 id="test-account-heading" className="h5 mb-2">{t('pages.userShow.testAccount.heading')}</h2>
      <div className="d-flex flex-wrap align-items-center gap-2">
        <span data-testid="test-account-state" data-test-account={String(isTestAccount)}>
          {isTestAccount ? (
            <Badge bg="info" text="dark">{t('pages.userShow.testAccount.badge')}</Badge>
          ) : (
            <span className="text-body-secondary">{t('pages.userShow.testAccount.notMarked')}</span>
          )}
        </span>
        {canChange ? (
          <Button
            type="button"
            size="sm"
            variant="outline-secondary"
            data-testid="test-account-button"
            onClick={onClick}
          >
            <i className="fa-solid fa-flask me-2" aria-hidden="true" />
            {t(`pages.userShow.testAccount.actions.${confirmKey}`)}
          </Button>
        ) : null}
      </div>
      <p className="form-text mb-0 mt-1">{t('pages.userShow.testAccount.help')}</p>
    </section>
  );
}

TestAccountPanel.propTypes = {
  userId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
  accountName: PropTypes.string.isRequired,
  email: PropTypes.string.isRequired,
  isTestAccount: PropTypes.bool.isRequired,
  canChange: PropTypes.bool.isRequired,
  requestConfirmation: PropTypes.func.isRequired,
  onChanged: PropTypes.func.isRequired,
  onError: PropTypes.func.isRequired
};

export default TestAccountPanel;
