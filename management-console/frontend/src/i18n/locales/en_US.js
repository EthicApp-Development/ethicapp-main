export default {
  app: {
    title: 'Management Console',
    subtitle: 'Single-tenant user operations'
  },
  nav: {
    aiServices: 'AI services',
    users: 'Users',
    institution: 'Institution',
    installationTexts: 'Legal texts',
    diagnostics: 'Diagnostics',
    profile: 'Profile',
    logout: 'Log out',
    collapseSidebar: 'Collapse navigation',
    expandSidebar: 'Expand navigation'
  },
  filters: {
    keywords: 'Search by first name, last name, or email',
    role: 'Filter by role',
    allRoles: 'All roles',
    status: 'Filter by status',
    allStatuses: 'All statuses',
    testAccount: 'Test accounts',
    allAccounts: 'All accounts',
    testAccountOptions: {
      true: 'Test accounts only',
      false: 'Without test accounts'
    },
    search: 'Search'
  },
  roles: {
    P: 'Professor',
    A: 'Student',
    S: 'Administrator'
  },
  genders: {
    F: 'Female',
    M: 'Male',
    O: 'Other'
  },
  sensitiveAction: {
    defaultTitle: 'Confirm this action',
    loading: 'Checking how to confirm...',
    passwordIntro: 'To confirm, enter your administrator password and complete the reCAPTCHA.',
    passwordHelp: 'The password of the administrator account you are signed in with.',
    passkeyIntro: 'To confirm, use your administrator passkey.',
    passkeyHelp: 'Your browser will ask for your passkey when you confirm.',
    passkeyUnsupported: 'This administrator has passkeys, so sensitive actions must be confirmed with one, but this browser does not support passkeys. Use a browser that does.',
    fields: {
      adminPassword: 'Administrator password'
    },
    actions: {
      cancel: 'Cancel',
      close: 'Close',
      confirm: 'Confirm',
      confirmWithPasskey: 'Confirm with passkey'
    },
    errors: {
      invalidPassword: 'The administrator password is not correct. Nothing was changed.',
      invalidPasskey: 'The passkey could not be verified. Nothing was changed.',
      invalidRecaptcha: 'The reCAPTCHA check failed. Complete it again. Nothing was changed.',
      passkeyRequired: 'This administrator has passkeys, so this action must be confirmed with a passkey. Nothing was changed.',
      passkeyFailed: 'The passkey confirmation did not complete. Nothing was changed; you can try again.'
    }
  },
  passwordRules: {
    helpText: 'Minimum {{minLength}} characters and at least {{minSymbols}} symbols.',
    minLength: 'At least {{minLength}} characters',
    minSymbols: 'At least {{minSymbols}} symbols',
    matches: 'The confirmation matches'
  },
  pages: {
    aiServices: {
      heading: 'AI services',
      description: 'Decide whether this installation uses external AI services through AI Additions, and which services are allowed.',
      loading: 'Loading AI services...',
      loadError: 'Unable to load the AI services configuration.',
      noConnection: {
        title: 'This installation uses no external AI',
        body: 'No AI Additions connection is configured, so EthicApp sends nothing to any AI service. Enter a connection below to enable AI services.'
      },
      connection: {
        heading: 'Connection',
        description: 'Where EthicApp reaches AI Additions. Running activities follow this connection when it changes. The AI Additions client credentials stay deployment secrets of EthicApp.',
        lastUpdated: 'Last saved {{date}} by {{author}}.',
        lastUpdatedNoAuthor: 'Last saved {{date}}.',
        saveSuccess: 'Connection saved.',
        saveError: 'Unable to save the connection.',
        removeSuccess: 'Connection removed. This installation no longer uses external AI.',
        removeError: 'Unable to remove the connection.',
        testError: 'Unable to run the connection test.',
        fields: {
          baseUrl: 'AI Additions URL',
          baseUrlHelp: 'An http:// or https:// URL with a host (a Docker-internal name or an external host) and an optional path, for example https://ai.example.org/base. User names, passwords, query strings and fragments are not allowed; a trailing slash is removed.',
          keycloakPublicUrl: 'Keycloak public URL (optional)',
          keycloakPublicUrlHelp: 'Only needed when AI Additions publishes Keycloak at another URL. Same rules as the AI Additions URL. Defaults to the AI Additions URL followed by /keycloak.'
        },
        errors: {
          INVALID_BASE_URL: 'Enter an http:// or https:// AI Additions URL with a host and an optional path, without user name, password, query string or fragment.',
          INVALID_KEYCLOAK_PUBLIC_URL: 'Enter an http:// or https:// Keycloak URL with a host and an optional path, without user name, password, query string or fragment, or leave it empty.'
        },
        actions: {
          test: 'Test connection',
          save: 'Save connection',
          remove: 'Remove connection'
        },
        test: {
          token: 'Token request',
          issuer: {
            label: 'Token issuer',
            invalidToken: 'The token is not a JWT with an issuer (iss), so its issuer could not be checked.',
            mismatchExplanation: 'The token issuer differs from the one EthicApp expects for these URLs. With this connection, EthicApp would reject every callback from AI Additions. The expected issuer is the Keycloak public URL (or the AI Additions URL followed by /keycloak) plus /realms/<realm>.',
            expected: 'Expected',
            actual: 'In the token',
            suggestion: 'Keycloak public URL that matches the token:',
            realmMismatch: 'The realm in the token differs from the one EthicApp uses (AI_ADDITIONS_KEYCLOAK_REALM), so no Keycloak public URL fixes this; check the EthicApp deployment.'
          },
          catalog: 'Catalog read',
          success: 'The connection works. AI Additions offers {{count}} services.',
          failure: 'The connection test failed. The URLs were not saved.',
          status: {
            ok: 'OK',
            failed: 'Failed',
            skipped: 'Not attempted'
          }
        },
        confirmSave: {
          title: 'Save the AI Additions connection?',
          body: 'EthicApp will reach AI Additions at {{baseUrl}}.',
          details: 'Running activities follow the new connection.'
        },
        remove: {
          title: 'Remove the AI Additions connection?',
          body: 'This stops every AI call immediately, including in activities that are running now.',
          policyKept: 'The allowed services and their history are kept, and apply again if a connection is saved later.',
          confirm: 'Remove and stop all AI'
        }
      },
      services: {
        heading: 'Allowed services',
        description: 'The services this AI Additions deployment offers. EthicApp can only use the allowed services.',
        launchNotice: 'Saving creates a new policy version. Only activities launched afterwards use it; running activities keep the version they were launched with.',
        noConnection: 'Configure a connection to see the services AI Additions offers.',
        loading: 'Loading the AI Additions catalog...',
        empty: 'This AI Additions deployment offers no services.',
        retry: 'Try again',
        allowService: 'Allow {{name}}',
        yes: 'Yes',
        no: 'No',
        available: 'Available',
        unavailable: 'Unavailable',
        noAdapters: 'None',
        adaptersHelp: 'Switch an adapter off to stop that analysis or feature while the rest of the service keeps working.',
        adapterNeedsService: 'Allow the service to switch its adapters on or off.',
        enableAdapter: 'Enable {{name}}',
        scopes: {
          case: 'Case analyses',
          design: 'Design analyses',
          response: 'Responses',
          chat: 'Chat',
          other: 'Other'
        },
        note: 'Note (optional)',
        notePlaceholder: 'Why this change? For example, the course or study it is for.',
        save: 'Save as a new version',
        saveSuccess: 'Version {{version}} saved.',
        saveError: 'Unable to save the new version.',
        staleIds: 'The current version allows services that AI Additions no longer offers ({{ids}}). They are left out of the new version.',
        disallowAll: 'Allow no services',
        disallowAllHelp: 'The catalog cannot be read, so services cannot be allowed now. You can still save a version that allows no services.',
        disallowAllNoConnectionHelp: 'No connection is configured, so services cannot be allowed now. The current version still allows some; you can save a version that allows none.',
        columns: {
          allowed: 'Allowed',
          service: 'Service',
          usesLlm: 'Uses an LLM',
          availability: 'Availability',
          adapters: 'EthicApp adapters it enables'
        },
        confirmSave: {
          title: 'Save a new policy version?',
          allowed: 'The new version allows these services: {{services}}.',
          none: 'The new version allows no services.',
          disabledAdapters: 'These adapters are switched off: {{adapters}}.',
          confirm: 'Save version'
        },
        errors: {
          unknownIds: 'AI Additions does not offer these services: {{ids}}.',
          catalogUnavailable: 'The catalog could not be read to check the selected services.',
          unknownAdapterIds: 'These adapters do not belong to the allowed services, so they cannot be switched off: {{ids}}.'
        }
      },
      history: {
        heading: 'Version history',
        description: 'Every saved policy, newest first. Versions are never edited. Sessions count only launched activities pinned to each version.',
        empty: 'No versions yet.',
        current: 'Current',
        systemAuthor: 'System',
        noServices: 'No services',
        noDisabledAdapters: 'None',
        columns: {
          version: 'Version',
          date: 'Date',
          author: 'Author',
          allowed: 'Allowed services',
          disabledAdapters: 'Switched-off adapters',
          note: 'Note',
          sessions: 'Launched sessions'
        }
      },
      errors: {
        not_configured: 'No AI Additions connection is configured.',
        credentials_missing: 'EthicApp has no AI Additions client credentials, so no request was sent. Set AI_ADDITIONS_KEYCLOAK_CLIENT_ID and AI_ADDITIONS_KEYCLOAK_CLIENT_SECRET in the EthicApp deployment configuration and redeploy it (see "AI Services" in INSTALL.md).',
        unreachable: 'AI Additions could not be reached.',
        unauthorized: 'AI Additions rejected the EthicApp credentials.',
        invalid_response: 'AI Additions answered with an unexpected response.',
        issuer_mismatch: 'The token issuer differs from the expected one.',
        ethicapp_error: 'EthicApp could not complete the request. Check that the EthicApp service is running and up to date.',
        generic: 'The request failed. Try again in a few seconds.'
      }
    },
    users: {
      heading: 'User management',
      description: 'This section will centralize user administration workflows.',
      columns: {
        firstname: 'First name',
        lastname: 'Last name',
        email: 'Email',
        role: 'Role',
        status: 'Status',
        createdAt: 'Created',
        actions: 'Actions'
      },
      status: {
        active: 'Active',
        inactive: 'Deactivated',
        pending: 'Pending confirmation'
      },
      actions: {
        view: 'View details',
        create: 'Create account'
      },
      createdAtUnknown: 'Unknown',
      sort: {
        newestFirst: 'Sort newest first',
        oldestFirst: 'Sort oldest first'
      },
      empty: 'No users found for the selected filters.',
      pagination: 'Page {{page}} of {{totalPages}} ({{total}} users)',
      accountDeleted: 'The account was deleted. Its email can be used to sign up again.',
      testAccount: 'Test account'
    },
    userShow: {
      heading: 'Account details',
      back: 'Back',
      roleHelp: 'Only student/professor role transitions are allowed.',
      saveSuccess: 'User updated successfully.',
      saveError: 'Unable to update user.',
      passwordResetSuccess: 'Password recovery email was sent.',
      passwordResetError: 'Unable to trigger password recovery flow.',
      impersonationError: 'Unable to start professor impersonation.',
      confirmAccountSuccess: 'Account confirmed. {{name}} can now sign in with the password they chose when signing up.',
      confirmAccountError: 'Unable to confirm the account.',
      unsavedChangesHint: {
        template: 'Save or discard your changes before {{actions}} this account.',
        confirm: 'confirming',
        delete: 'deleting',
        forget: 'forgetting',
        setPassword: 'setting the password of',
        or: 'or',
        orBeforeO: 'or'
      },
      errors: {
        accountNotPending: 'This account is not pending confirmation any more, so it was not changed. Its current status is shown below.',
        accountChanged: 'The email of this account changed since the page was loaded, so it was not confirmed. Check the email shown below and try again.',
        userNotFound: 'This account no longer exists.',
        invalidUserId: 'The account identifier is not valid.'
      },
      accountStatus: {
        active: {
          label: 'Active',
          description: 'The email is confirmed and the owner can sign in.'
        },
        pending: {
          label: 'Pending confirmation',
          description: 'The owner signed up but never confirmed their email, so they cannot sign in yet.'
        },
        inactive: {
          label: 'Deactivated by an administrator',
          description: 'The email was confirmed, but an administrator deactivated the account, so the owner cannot sign in.'
        },
        anonymized: {
          label: 'Anonymized',
          description: 'This account was anonymized and no longer identifies anyone.'
        }
      },
      fields: {
        firstname: 'First name',
        lastname: 'Last name',
        gender: 'Gender',
        role: 'Role',
        status: 'Account status',
        createdAt: 'Created',
        lastLogin: 'Last login',
        email: 'Email',
        emailConfirmation: 'Confirm email'
      },
      confirm: {
        save: {
          title: 'Save the changes to this account?',
          body: 'The account of {{name}} will be updated.',
          confirm: 'Save changes'
        },
        passwordReset: {
          title: 'Send a password recovery email?',
          body: 'A password recovery email will be sent to {{email}}.',
          confirm: 'Send email'
        },
        confirmAccount: {
          title: 'Confirm this account?',
          body: 'The email {{email}} will be marked as confirmed and the account activated. {{name}} will be able to sign in with the password they chose when signing up. No email is sent.',
          confirm: 'Confirm account'
        },
        impersonation: {
          title: 'Sign in as this professor?',
          body: 'You will use EthicApp as {{name}} until you go back to the management console.',
          confirm: 'Sign in as professor'
        }
      },
      status: {
        active: 'Active account',
        inactive: 'Inactive account',
        pendingActivationHelp: 'To activate a pending account, use “Confirm account”.',
        createdAtUnknown: 'Unknown (not recorded)',
        neverLoggedIn: 'Never'
      },
      actions: {
        save: 'Save changes',
        cancel: 'Cancel',
        triggerPasswordReset: 'Trigger password recovery',
        confirmAccount: 'Confirm account',
        discardChanges: 'Discard changes',
        impersonateProfessor: 'Sign in as professor'
      },
      deleteAccount: {
        action: 'Delete account',
        title: 'Delete this account?',
        body: 'The account of {{name}} ({{email}}) will be deleted permanently. This cannot be undone. The email can then be used to sign up again.',
        createdAgo: 'The account was created {{age}} ({{date}}) and was never activated.',
        createdUnknown: 'How long the account has been pending is unknown: it was created before creation dates were recorded.',
        confirm: 'Delete account',
        error: 'Unable to delete the account.',
        errors: {
          accountNotDeletable: 'Only accounts that were never activated can be deleted, and this one was activated or used. It was not deleted; its current status is shown below.',
          accountChanged: 'The email of this account changed since the page was loaded, so it was not deleted. Check the email shown below and try again.',
          accountReferenced: 'This account has {{data}} (table {{table}}), so it was not deleted.'
        },
        referenceCategories: {
          activities: 'activity participations',
          teams: 'team memberships',
          responses: 'activity responses or chat messages',
          authoredContent: 'cases or designs it created',
          administration: 'administrative records',
          aiServices: 'AI service jobs or results',
          accountData: 'account data'
        }
      },
      testAccount: {
        heading: 'Test account',
        badge: 'Test account',
        notMarked: 'This is not a test account.',
        help: 'Test accounts are kept for trainings and tests: the scheduled anonymization of students skips them. Forgetting the account from this page still works.',
        actions: {
          mark: 'Mark as test account',
          unmark: 'Remove test account mark'
        },
        confirm: {
          mark: {
            title: 'Mark this account as a test account?',
            body: 'The scheduled anonymization of students will skip the account of {{name}} ({{email}}) until the mark is removed.',
            confirm: 'Mark as test account'
          },
          unmark: {
            title: 'Remove the test account mark?',
            body: 'The account of {{name}} ({{email}}) will be handled like any other account, also by the scheduled anonymization of students.',
            confirm: 'Remove mark'
          }
        },
        markSuccess: '{{name}} is now a test account.',
        unmarkSuccess: '{{name}} is no longer a test account.',
        error: 'Unable to change the test account mark.',
        errors: {
          accountAnonymized: 'This account was anonymized, so it was not changed.',
          roleNotAllowed: 'Only student and teacher accounts can be test accounts, so it was not changed.',
          userNotFound: 'This account no longer exists.'
        }
      },
      textAcceptance: {
        heading: 'Acceptance of legal texts',
        loadError: 'Could not load which texts this account accepted.',
        columns: {
          document: 'Document',
          version: 'Accepted version',
          date: 'Date',
          where: 'Where',
          status: 'Status'
        },
        documents: {
          privacy: 'Privacy policy',
          'sign-up-notice': 'Sign-up notice',
          terms: 'Terms of use',
          'cookie-notice': 'Cookie notice'
        },
        locales: {
          es_CL: 'Spanish',
          en_US: 'English'
        },
        version: 'Version {{version}}',
        bundled: 'Text included with EthicApp',
        bundledHash: 'SHA-256 of the included text: {{hash}}',
        notAccepted: 'Not accepted',
        contexts: {
          sign_up: 'Account creation',
          sign_in: 'Sign-in'
        },
        status: {
          current: 'Up to date',
          pendingVersion: 'Pending: version {{version}}',
          pendingBundled: 'Pending: included text',
          outdated: 'Earlier version',
          unknown: 'Not verified'
        },
        footnote: 'A pending acceptance is asked for at the next sign-in. When the account is anonymized, this record is kept without personal data.'
      }
    },
    userForget: {
      action: 'Forget this student',
      success: 'EthicApp forgot {{name}}. The account is disabled and anonymized. The AI services are asked to erase their data in the background.',
      error: 'Unable to forget the student.',
      confirm: {
        title: 'Forget this student?',
        body: 'EthicApp will forget {{name}} ({{email}}). This cannot be undone.',
        detailAccount: 'The account is disabled at once: open sessions stop working and the old credentials no longer sign in.',
        detailIdentity: 'The name, email and profile data are replaced with anonymous values.',
        detailResponses: 'Written responses and chat messages are replaced with a placeholder. Their rows are kept, so group chats stay consistent.',
        detailAiServices: 'The text kept with AI service work in EthicApp is erased, and the Argumentation Tutor and Polyadic Agents are asked to erase what they keep about the student, in the background.',
        confirm: 'Forget student'
      },
      errors: {
        accountAnonymized: 'This account was already anonymized, so it was not changed. Its current status is shown below.',
        notAStudent: 'Only student accounts can be forgotten here, so this account was not changed.',
        accountChanged: 'The email of this account changed since the page was loaded, so it was not forgotten. Check the account shown below and try again.'
      },
      status: {
        heading: 'Data erasure',
        help: 'The AI services erase their data in the background. A service that is unavailable is retried automatically, with growing intervals.',
        ethicapp: 'EthicApp',
        done: '{{service}} ✓',
        pending: '{{service}}: pending',
        retrying: '{{service}}: retrying',
        failed: '{{service}}: failed',
        lastError: 'Last error: {{code}}',
        none: 'No AI service erasure was recorded for this account: it was anonymized before EthicApp asked the AI services to forget students.',
        unavailable: 'The erasure status of the AI services is unavailable right now, because EthicApp could not be reached.',
        retry: 'Retry the erasure',
        retryError: 'Unable to retry the erasure now, because EthicApp could not be reached.',
        files: 'Files',
        filesSummary: 'EthicApp deletes the files of deleted cases and the profile images in the background: {{done}} of {{total}} deleted, {{skipped}} kept because another case still uses them.',
        services: {
          'argumentation-tutor': 'Tutor',
          'polyadic-agent': 'Polyadic'
        }
      }
    },
    userForgetTeacher: {
      action: 'Forget this teacher',
      success: 'EthicApp forgot {{name}}. The account is disabled and anonymized, and their materials were handled as the dialog described. Files and the AI services are erased in the background.',
      error: 'Unable to forget the teacher.',
      plan: {
        title: 'Forget this teacher?',
        body: 'EthicApp will forget {{name}} ({{email}}). This cannot be undone. This is what will happen:',
        loading: 'Counting the teacher\'s activities and materials...',
        loadError: 'Unable to count the teacher\'s activities and materials. Close this dialog and try again.',
        openActivities: 'Open activities are finished first, with their students notified: {{count}}.',
        openActivitiesUnavailable: 'Open activities: {{count}}. EthicApp could not be reached to finish them; until it can, forgetting stops before changing anything.',
        casesDeleted: 'Cases deleted with their files, because they are private, were never used in an activity and were never copied: {{count}}.',
        designsDeleted: 'Designs deleted, because they are private, were never used in an activity and were never copied: {{count}}.',
        keptWithRecipient: 'What stays goes to {{name}}: cases ({{cases}}), designs ({{designs}}) and activities ({{activities}}).',
        keptWithoutRecipient: 'What stays remains under the anonymized account, where nobody can edit it: cases ({{cases}}), designs ({{designs}}) and activities ({{activities}}).',
        copies: 'Copies other teachers made keep working: cases ({{cases}}) and designs ({{designs}}).',
        attribution: 'The teacher\'s name stays as the author of their cases and designs, and their email is erased everywhere. Case texts and PDFs are not changed.',
        account: 'The account is disabled and becomes "Former Teacher {{id}}", their chat messages are replaced with a placeholder, and the AI services are asked to erase what they keep.',
        recipientHeading: 'Recipient (optional)',
        recipientHelp: 'Choose an active teacher to receive the cases, designs and activities that stay.',
        recipientSearch: 'Search teachers by name or email',
        recipientSearchButton: 'Search',
        recipientNoResults: 'No other active teacher matches.',
        recipientSearchError: 'Unable to search teachers.',
        recipientSelected: 'Recipient: {{name}} ({{email}})',
        recipientChoose: 'Choose',
        recipientRemove: 'Remove recipient',
        recipientWarning: '{{name}} will own the activities and will see their students\' names and responses.',
        cancel: 'Cancel',
        continue: 'Continue'
      },
      confirm: {
        title: 'Forget this teacher?',
        body: 'EthicApp will forget {{name}} ({{email}}). This cannot be undone.',
        detailActivities: 'Open activities finished first: {{count}}.',
        detailDeleted: 'Deleted: cases ({{cases}}) and designs ({{designs}}).',
        detailRecipient: 'The remaining cases, designs and activities go to {{name}} ({{email}}).',
        detailNoRecipient: 'The remaining cases, designs and activities stay under the anonymized account.',
        detailAccount: 'The account is disabled and anonymized; the teacher\'s name stays only as the author of their materials.',
        confirm: 'Forget teacher'
      },
      errors: {
        accountAnonymized: 'This account was already anonymized, so it was not changed. Its current status is shown below.',
        notATeacher: 'This account is no longer a teacher, so it was not forgotten. Check the account shown below.',
        accountChanged: 'The email of this account changed since the page was loaded, so it was not forgotten. Check the account shown below and try again.',
        recipientUnavailable: 'The chosen recipient is no longer an active teacher, so nothing was changed. Choose another recipient, or none.',
        recipientChanged: 'The email of the chosen recipient changed, so nothing was changed. Choose the recipient again.',
        openActivities: 'An activity of the teacher was opened while they were being forgotten, so nothing was anonymized. Try again: it will be finished first.',
        activitiesNotFinished: 'EthicApp could not finish the teacher\'s open activities, so nothing was anonymized. Try again later.'
      }
    },
    profile: {
      heading: 'Administrator profile',
      loading: 'Loading profile...',
      loadError: 'Unable to load administrator profile.',
      passwordHeading: 'Change password',
      passwordDescription: 'Update your administrator password without using password recovery.',
      passwordChangeSuccess: 'Password updated successfully.',
      passwordChangeError: 'Unable to update password.',
      passkeys: {
        heading: 'Passkeys',
        description: 'Register a passkey for stronger administrator authentication.',
        empty: 'No passkeys have been registered for this administrator yet.',
        unsupported: 'This browser does not support passkeys.',
        defaultName: 'Unnamed passkey',
        neverUsed: 'Never',
        createdAt: 'Created: {{date}}',
        lastUsedAt: 'Last used: {{date}}',
        registerSuccess: 'Passkey registered successfully.',
        registerError: 'Unable to register passkey.',
        deleteSuccess: 'Passkey removed successfully.',
        deleteError: 'Unable to remove passkey.',
        fields: {
          name: 'Passkey name',
          namePlaceholder: 'MacBook Touch ID, YubiKey, phone...',
          deletePassword: 'Current password to remove passkeys'
        },
        actions: {
          add: 'Add passkey',
          remove: 'Remove'
        }
      },
      fields: {
        name: 'Name',
        email: 'Email',
        role: 'Role',
        currentPassword: 'Current password',
        newPassword: 'New password',
        passwordConfirmation: 'Confirm new password'
      },
      errors: {
        required: 'Complete all password fields.',
        weakPassword: 'The new password must have at least {{minLength}} characters and {{minSymbols}} symbols.',
        passwordMismatch: 'New password and confirmation do not match.'
      },
      actions: {
        changePassword: 'Change password'
      }
    },
    userCreate: {
      heading: 'Create account',
      description: 'Create a student or teacher account. The account starts active, with its email confirmed, so the person can sign in at once with the password you set here.',
      back: 'Back to users',
      choose: 'Choose an option',
      fields: {
        firstname: 'First name',
        lastname: 'Last name',
        email: 'Email',
        gender: 'Gender',
        role: 'Role',
        locale: 'Account language',
        password: 'Password',
        passwordConfirmation: 'Confirm the password'
      },
      emailHelp: 'Check it carefully: the account starts with this email already confirmed.',
      localeHelp: 'The language of EthicApp and of the welcome email for this person.',
      locales: {
        es_CL: 'Spanish (Chile)',
        en_US: 'English (United States)'
      },
      generatePassword: 'Generate password',
      copyPassword: 'Copy password',
      passwordCopied: 'Password copied',
      showPassword: 'Show passwords',
      hidePassword: 'Hide passwords',
      generatedHint: 'Write down or copy this password now: EthicApp does not show it again or send it by email. You can edit it or type your own.',
      confirmedNote: 'The account is created active, with its email confirmed.',
      welcomeEmailNote: 'The person receives a welcome email with the sign-in link, the privacy policy and the terms of use. The email does not include the password.',
      handOverNote: 'Give the password to the person through a secure channel, outside EthicApp. You can change it later from the account page.',
      privacyNotice: 'I informed this person of the EthicApp privacy policy and terms of use, and I take responsibility for having done so.',
      submit: 'Create account',
      confirm: {
        title: 'Create this account?',
        body: 'An account will be created for {{name}} ({{email}}) with the role {{role}}.',
        detailConfirmed: 'The account starts active, with its email confirmed.',
        detailWelcomeEmail: 'The person receives a welcome email without the password.',
        detailHandOver: 'Give the password through a secure channel.',
        confirm: 'Create account'
      },
      created: 'The account was created and the welcome email was sent. Give the password to the person through a secure channel.',
      createdWelcomeEmailFailed: 'The account was created, but sending the welcome email could not be confirmed. Give the password through a secure channel and tell the person the sign-in link, the privacy policy and the terms of use.',
      error: 'The account could not be created.',
      errors: {
        emailAlreadyRegistered: 'An account with this email already exists. Look for it in the users list.',
        privacyNoticeNotConfirmed: 'Confirm that you informed the person of the privacy policy and the terms of use.'
      }
    },
    userSetPassword: {
      action: 'Set password',
      title: 'Set a password for {{name}}',
      intro: 'Choose a temporary password for {{name}} ({{email}}).',
      sessionsNote: 'Every open session of this user ends at once.',
      handOverNote: 'Give the password to the user in person. EthicApp does not send it and does not ask them to change it.',
      fields: {
        newPassword: 'New password',
        passwordConfirmation: 'Confirm the new password'
      },
      show: 'Show passwords',
      hide: 'Hide passwords',
      cancel: 'Cancel',
      continue: 'Continue',
      confirm: {
        title: 'Set this password?',
        body: 'The password of {{name}} ({{email}}) will be replaced.',
        detailSessions: 'Every open session of this user ends at once.',
        detailHandOver: 'Give the password to the user in person.',
        confirm: 'Set password'
      },
      success: 'The password of {{name}} was set and their open sessions were closed. Give them the password in person.',
      error: 'Unable to set the password.',
      errors: {
        accountChanged: 'The email of this account changed since the page was loaded, so the password was not set. Check the account shown below and try again.',
        accountAnonymized: 'This account was anonymized, so its password was not set.',
        roleNotAllowed: 'Only student and teacher accounts can have their password set here, so it was not set.',
        ownAccount: 'Change your own password from your profile.',
        notLocalAccount: 'This account does not sign in with a password, so none was set.',
        userNotFound: 'This account no longer exists.'
      }
    },
    diagnostics: {
      heading: 'Health diagnostics',
      description: 'Check whether this deployment can resolve and reach the external services it depends on.',
      vantagePoint: 'Results show the network as seen from the management-console container. Services in the same docker compose project share its DNS configuration, so they usually see the same results; a service with its own DNS or network settings may differ.',
      noTargets: 'No diagnostics targets are configured. Set {{variable}} on the management-console service to list the hosts to check.',
      requestError: 'The check could not be run. Try again in a few seconds.',
      running: 'Running check...',
      lastRun: 'Last run: {{time}}',
      actions: {
        run: 'Run checks'
      },
      status: {
        ok: 'OK',
        failed: 'Failed',
        skipped: 'Skipped'
      },
      columns: {
        target: 'Target'
      },
      dns: {
        heading: 'DNS resolution',
        description: 'Resolves each target through the operating system resolver used by the applications and by querying the DNS servers directly.',
        containerResolvers: 'Container resolvers',
        upstreamResolvers: 'Upstream resolvers (Docker)',
        upstreamUnknown: 'Not reported by Docker',
        columns: {
          lookup: 'System resolver',
          resolve: 'DNS servers'
        }
      },
      connectivity: {
        heading: 'Outbound connectivity',
        description: 'Opens a connection to each target and reports the first stage that fails: DNS, TCP or TLS.',
        deadlineExceeded: 'The check reached its time limit before every target finished.',
        failedAt: 'Failed at {{stage}}',
        notRun: 'Not run',
        certificate: 'Issued by {{issuer}}, valid until {{validTo}}',
        columns: {
          result: 'Result'
        },
        stages: {
          dns: 'DNS',
          tcp: 'TCP',
          tls: 'TLS'
        }
      },
      errorHints: {
        ENOTFOUND: 'The name does not exist or the resolver could not find it.',
        ETIMEOUT: 'No answer within the time limit.',
        ESERVFAIL: 'The DNS server failed to answer the query.',
        ECONNREFUSED: 'The host is reachable but nothing accepts connections on this port.',
        ENETUNREACH: 'There is no network route to this address.',
        EHOSTUNREACH: 'The host cannot be reached.',
        ENODATA: 'The name exists but has no addresses.',
        EDEADLINE: 'The overall time limit for the check was reached.',
        CERT_HAS_EXPIRED: 'The server certificate has expired.',
        ERR_TLS_CERT_ALTNAME_INVALID: 'The server certificate does not match this host name.',
        DEPTH_ZERO_SELF_SIGNED_CERT: 'The server uses a self-signed certificate.',
        SELF_SIGNED_CERT_IN_CHAIN: 'The certificate chain includes an untrusted self-signed certificate, which may indicate a TLS-intercepting proxy.',
        UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'The server certificate could not be verified against a trusted authority.'
      }
    },
    installationTexts: {
      heading: 'Legal texts',
      description: 'Texts EthicApp shows the users of this installation. An installation text replaces the one bundled with EthicApp for that document and language.',
      breadcrumb: '{{document}} · {{locale}}',
      unknownPublisher: 'Account #{{id}}',
      locales: {
        es_CL: 'Spanish',
        en_US: 'English'
      },
      documents: {
        privacy: {
          name: 'Privacy policy',
          where: '/privacy page and sign-up',
          previewWhere: 'the privacy page and at sign-up'
        },
        signUpNotice: {
          name: 'Sign-up notice',
          where: 'Account sign-up form',
          previewWhere: 'the account sign-up form'
        },
        terms: {
          name: 'Terms of use',
          where: '/terms page',
          previewWhere: 'the terms of use page'
        },
        cookieNotice: {
          name: 'Cookie notice',
          where: 'First visit',
          previewWhere: 'the notice of their first visit'
        }
      },
      list: {
        loading: 'Loading texts...',
        loadError: 'The texts could not be loaded. Users still see the latest published version.',
        retry: 'Retry',
        columns: {
          document: 'Document',
          locale: 'Language',
          current: 'Current text',
          published: 'Published',
          actions: 'Actions'
        },
        installationVersion: 'Installation · version {{version}}',
        bundled: 'Bundled with EthicApp',
        publishedOn: '{{date}} · {{author}}',
        unchanged: 'No changes',
        edit: 'Edit',
        history: 'History',
        acceptanceNote: 'When a new version of the privacy policy or of the sign-up notice is published, or the bundled text is restored, every user must accept it at their next sign-in, unless you mark it as a minor change.'
      },
      preview: {
        newTabHint: 'opens in a new tab'
      },
      editor: {
        loading: 'Loading the text...',
        loadError: 'This text could not be loaded. Users still see the latest published version.',
        markdownLabel: 'Markdown text',
        help: 'Supports headings (##), lists (-), bold, italics and links that start with https:// or mailto:. HTML is shown as text.',
        count: '{{count}} / {{limit}} characters',
        overLimit: 'The text is longer than allowed. Shorten it to publish it.',
        sitePathLinks: 'The text links to paths of this site, such as /privacy. An installation text only allows https:// and mailto: links, so those links will show as text. Replace them with the full address.',
        bundledNotice: {
          loaded: 'The text bundled with EthicApp was loaded, filled in with the current details of the Institution page. Once published, the text no longer follows changes to that page.',
          valuesUnavailable: 'The text bundled with EthicApp was loaded, but this installation\'s details could not be read: the institution name and the privacy contact kept the generic wording. Review them before publishing.'
        },
        previewLabel: 'Preview',
        previewHelp: 'This is how users will see it in {{where}}.',
        emptyPreview: 'No text. An empty text cannot be published; to show the text bundled with EthicApp, use "Return to the bundled text" in the history.',
        loadBundled: 'Load the bundled text',
        discard: 'Discard changes',
        cancel: 'Cancel',
        review: 'Review and publish',
        unchangedHint: 'The text is the same as the published version.',
        discardConfirm: 'You have unpublished changes. Leave and discard them?',
        publishedVersion: 'Published: version {{version}}',
        unsaved: 'Unpublished changes'
      },
      publish: {
        title: 'Publish version {{version}} · {{document}}',
        replacesVersion: 'replaces version {{version}}, published on {{date}}.',
        replacesBundled: 'replaces the text bundled with EthicApp.',
        consequencesTitle: 'What publishing does',
        consequences: {
          mustAccept: '{{count}} active accounts must accept the new version at their next sign-in. Until then they cannot use the application.',
          mustAcceptOne: '{{count}} active account must accept the new version at its next sign-in. Until then it cannot use the application.',
          mustAcceptNone: 'There are no active accounts in this language today. Every account must accept the new version at its next sign-in.',
          mustAcceptUnknown: 'Every active account must accept the new version at its next sign-in. Until then it cannot use the application.',
          noAcceptance: 'Users will not be asked to accept this version: it stands as a minor change of the one they accepted.',
          replacesVersion: 'Version {{version}} is no longer shown and stays in the history.',
          replacesBundled: 'The text bundled with EthicApp is no longer shown. You can return to it from the history.',
          visible: 'Users will see the new version in {{where}} the next time they load the page.',
          audit: 'The publication is recorded in the audit log with your account, without the text\'s content.'
        },
        changesFromVersion: 'Changes from version {{version}}',
        changesFromBundled: 'Changes from the bundled text',
        changes: {
          line: '{{sections}} · {{characters}} characters (before {{previous}}).',
          sections: '{{count}} sections changed ({{titles}})',
          oneSection: '1 section changed ({{titles}})',
          noSections: 'No content changes in the sections',
          introduction: 'opening text',
          added: '{{title}} (new)',
          removed: '{{title}} (removed)',
          more: 'and {{count}} more'
        },
        backToText: 'Review the text again',
        requiresAcceptance: 'Ask users to accept this version',
        reasonLabel: 'Reason for the change (optional, kept in the history)',
        reasonCount: '{{count}} / {{limit}} characters',
        cancel: 'Cancel',
        confirm: 'Publish version {{version}}',
        stepUpTitle: 'Publish version {{version}}',
        stepUpDescription: '{{document}} · {{locale}}. Confirm it is you to publish.'
      },
      history: {
        title: 'Version history',
        edit: 'Edit the text',
        loading: 'Loading the history...',
        loadError: 'The history could not be loaded. Users still see the latest published version.',
        columns: {
          version: 'Version',
          published: 'Published',
          author: 'By',
          reason: 'Reason',
          acceptedBy: 'Accepted by',
          actions: 'Actions'
        },
        acceptedOf: '{{accepted}} of {{total}} accounts',
        acceptedOfOne: '{{accepted}} of {{total}} account',
        accounts: '{{count}} accounts',
        accountsOne: '{{count}} account',
        noRecord: 'No record',
        minorChange: 'Minor change: no new acceptance',
        versionLabel: 'Version {{version}}',
        current: 'Current',
        returnedToBundled: 'Returned to the bundled text',
        view: 'View',
        useAsDraft: 'Use as draft',
        bundledLabel: 'Bundled text',
        bundledPublished: 'Bundled with EthicApp',
        bundledReason: 'Default text',
        close: 'Close',
        previewTitle: 'Version {{version}}',
        notices: {
          published: 'Version {{version}} was published. Users will see it the next time they load the page.',
          reset: 'The text bundled with EthicApp applies again (version {{version}} of the history).'
        },
        empty: {
          title: 'This document has no installation versions',
          body: 'Users see the text bundled with EthicApp. Edit the text to publish this installation\'s first version.'
        }
      },
      reset: {
        title: 'Return to the text bundled with EthicApp',
        description: 'The installation text is no longer shown. Users must accept the bundled text at their next sign-in. Earlier versions stay in this history.',
        descriptionNotAsked: 'The installation text is no longer shown. Earlier versions stay in this history.',
        requiresAcceptance: 'Ask users to accept the bundled text',
        action: 'Return to the bundled text',
        stepUpTitle: 'Return to the bundled text',
        stepUpDescription: '{{document}} · {{locale}}. Confirm it is you to return to the text bundled with EthicApp.',
        consequences: {
          bundledShown: 'The installation text is no longer shown: users will see the text bundled with EthicApp the next time they load the page, and every account must accept it at its next sign-in.',
          bundledShownNotAsked: 'The installation text is no longer shown: users will see the text bundled with EthicApp the next time they load the page.',
          historyKept: 'Earlier versions stay in the history, and you can use any of them as a draft.',
          audit: 'The change is recorded in the audit log with your account.'
        },
        confirm: 'Return to the bundled text'
      },
      errors: {
        versionConflict: 'Another administrator changed this text while you were editing it, so nothing was published. Your draft is still here; review the current version in the history before publishing.',
        resetConflict: 'Another administrator changed this text in the meantime, so nothing changed. The history now shows the current version.',
        unchangedContent: 'The text is the same as the current version. Nothing was published.',
        alreadyBundled: 'This document already shows the text bundled with EthicApp. Nothing changed.',
        emptyContent: 'An empty text cannot be published.',
        contentTooLong: 'The text is longer than 20,000 characters.',
        changeReasonTooLong: 'The reason is longer than 200 characters.',
        unknownDocument: 'This document does not exist.',
        bundledRevisionUnavailable: 'Could not check which bundled text EthicApp ships, so nothing changed. Try again in a few minutes.',
        saveFailed: 'The action could not be completed. Check the history before trying again.'
      }
    },
    institution: {
      heading: 'Institution',
      description: 'Configure the institutional identity and support contacts for this EthicApp installation.',
      loading: 'Loading institution...',
      loadError: 'Unable to load institution settings.',
      saveSuccess: 'Institution settings updated successfully.',
      saveError: 'Unable to update institution settings.',
      logoHelp: 'PNG or JPG, maximum 1 MB.',
      fields: {
        name: 'Institution name',
        logo: 'Institution logo',
        firstname: 'First name',
        lastname: 'Last name',
        email: 'Email',
        phoneCountryCode: 'Country code',
        phoneNumber: 'Phone number'
      },
      contacts: {
        technical: 'Technical contact',
        academic: 'Academic contact',
        data_privacy: 'Data privacy contact'
      },
      errors: {
        nameRequired: 'Institution name is required.',
        invalidLogoType: 'The logo must be a PNG or JPG image.',
        invalidLogoData: 'The logo file could not be processed.',
        logoTooLarge: 'The logo exceeds the 1 MB limit.'
      },
      actions: {
        save: 'Save institution',
        removeLogo: 'Remove logo'
      }
    }
  }
};
