const enUS = {
  passwordField: {
    defaultLabel: 'Password',
    visibility: {
      show: 'Show',
      hide: 'Hide'
    }
  },
  login: {
    title: 'Sign in',
    subtitle: 'Access with your credentials',
    noAccount: "Don't have an account?",
    createAccount: 'Create account',
    emailLabel: 'Email address',
    passwordLabel: 'Password',
    forgotPassword: 'Forgot your password?',
    submit: 'Sign in',
    submitting: 'Signing in...',
    checkingSession: 'Checking your session...',
    continuePolicyPrefix: 'By continuing, you agree to our',
    privacyPolicy: 'Privacy Policy',
    termsOfUse: 'Terms of Use',
    continuePolicyConnector: 'and',
    continuePolicySuffix: '.',
    errors: {
      emailRequired: 'Email is required.',
      passwordRequired: 'Password is required.',
      genericLoginError: 'We could not sign you in. Check your credentials.'
    },
    notices: {
      accountConfirmed: 'Your account has been confirmed. You can now sign in.',
      confirmationInvalid: 'The confirmation link is invalid or has expired. Use password recovery to request a new link.',
      confirmationError: 'We could not confirm your account. Use password recovery to request a new link.',
      passwordChanged: 'Your password was updated successfully. Please sign in again.',
      textsDeclined: 'You signed out without accepting. You cannot use EthicApp until you accept.',
      textsDeclinedContact: 'For questions, or to close your account, write to {{contact}}.'
    }
  },
  register: {
    pageTitle: 'Create account',
    pageSubtitle: 'Complete your details to sign up',
    fields: {
      firstname: 'First name',
      lastname: 'Last name',
      email: 'Email address',
      gender: 'Gender',
      password: 'Password',
      passwordConfirmation: 'Confirm password'
    },
    placeholders: {
      gender: 'Select an option'
    },
    genderOptions: {
      female: 'Female',
      male: 'Male',
      other: 'Other'
    },
    emailHelpText: 'Check that your email address is spelled correctly: we will send you a confirmation message right away.',
    passwordRules: {
      helpText: 'Minimum {{minLength}} characters and at least {{minSymbols}} symbols.',
      minLength: 'Minimum {{minLength}} characters',
      minSymbols: 'At least {{minSymbols}} symbols'
    },
    submit: 'Create account',
    submitting: 'Creating account...',
    privacyAcceptancePrefix: 'I have read and accept the',
    privacyPolicy: 'Privacy Policy',
    privacyVersion: '(version {{version}})',
    termsConnector: 'and the',
    termsOfUse: 'Terms of Use',
    privacyAcceptanceSuffix: '.',
    // The sign-up notice of the installation, or the bundled one, in its box
    // above the checkbox (epic #1245).
    signUpNoticeLabel: 'Sign-up notice',
    alreadyHaveAccount: 'Already have an account?',
    signInLink: 'Sign in',
    sent: {
      title: 'Check your email',
      subtitle: 'One more step to activate your account',
      sentTo: 'Your account is created. We sent a message to confirm it to:',
      openLink: 'Open that message and follow its link. You cannot sign in until your account is confirmed.',
      checkSpam: 'If you do not see it within a few minutes, check your spam or junk folder.',
      wrongEmailQuestion: 'Is the address misspelled? Then the message will not reach you: correct it and create the account again.',
      correctEmail: 'Correct my email',
      notArrivedPrefix: 'Still nothing after a while?',
      requestNewLink: 'Request a new link',
      notArrivedSuffix: ': we will send you one to choose your password, and using it confirms your account.',
      goToLogin: 'Go to sign in'
    },
    recoverPasswordLink: 'Recover password',
    errors: {
      firstnameRequired: 'First name is required.',
      lastnameRequired: 'Last name is required.',
      emailRequired: 'Email is required.',
      emailInvalid: 'Enter a valid email address.',
      genderRequired: 'You must select an option.',
      passwordRequired: 'Password is required.',
      passwordInvalid: 'Password must be at least {{minLength}} characters and include {{minSymbols}} symbols.',
      passwordConfirmationRequired: 'You must confirm the password.',
      passwordMismatch: 'Passwords do not match.',
      privacyAcceptanceRequired: 'You must accept the Privacy Policy and the Terms of Use to create an account.',
      textsUnavailable: 'The privacy texts could not be loaded. Reload the page and try again.',
      textsChanged: 'The privacy texts changed while you were filling in the form. Review them and tick the box again.',
      recaptchaRequired: 'You must complete the reCAPTCHA.',
      emailAlreadyRegistered: 'An account with that email already exists.',
      genericRegisterError: 'We could not complete sign up. Please try again.'
    }
  },
  forgotPassword: {
    pageTitle: 'Recover password',
    pageSubtitle: 'We will help you restore access to your account',
    emailLabel: 'Email address',
    instructions: 'Enter your account email and we will send a password reset link.',
    submit: 'Send instructions',
    submitting: 'Sending...',
    backToLogin: 'Back to sign in',
    successMessage: 'If an account exists for that email, you will receive reset instructions. Pending accounts can be activated from that link.',
    errors: {
      emailRequired: 'Email is required.',
      emailInvalid: 'Enter a valid email address.',
      recaptchaRequired: 'You must complete the reCAPTCHA.',
      genericForgotError: 'We could not process your request. Please try again.'
    }
  },
  resetPassword: {
    pageTitle: 'New password',
    pageSubtitle: 'Enter your new password to recover access',
    passwordLabel: 'New password',
    passwordConfirmationLabel: 'Confirm new password',
    submit: 'Update password',
    submitting: 'Updating...',
    backToLogin: 'Back to sign in',
    successMessage: 'Password updated successfully. If your account was pending confirmation, it is now active. You will be redirected to sign in.',
    passwordRules: {
      helpText: 'Minimum {{minLength}} characters and at least {{minSymbols}} symbols.',
      minLength: 'Minimum {{minLength}} characters',
      minSymbols: 'At least {{minSymbols}} symbols'
    },
    errors: {
      invalidToken: 'The recovery link is not valid.',
      passwordRequired: 'New password is required.',
      passwordInvalid: 'Password must be at least {{minLength}} characters and include {{minSymbols}} symbols.',
      passwordConfirmationRequired: 'You must confirm the password.',
      passwordMismatch: 'Passwords do not match.',
      genericResetError: 'We could not reset the password. Request a new link.'
    }
  },
  notFound: {
    code: '404',
    title: 'Page not found',
    message: 'The requested page does not exist or has been moved.',
    backToLogin: 'Back to sign in'
  },
  legal: {
    back: 'Back',
    // The date an installation published its own version of the text.
    publishedAt: 'Last updated: {{date}}',
    linkOpensInNewTab: 'opens in a new tab',
    fallbacks: {
      institutionName: 'the institution operating this EthicApp installation',
      privacyContact: 'the institution data privacy contact'
    },
    privacy: {
      title: 'Privacy Policy',
      updatedAt: 'Last updated: December 5, 2026'
    },
    terms: {
      title: 'Terms of Use',
      updatedAt: 'Last updated: October 29, 2026'
    }
  },
  // What a sign-in asks the account to accept before entering (#1250).
  acceptTexts: {
    documents: {
      privacy: {
        name: 'Privacy Policy',
        updatedTitle: 'We have updated the Privacy Policy',
        updatedIntro: 'To keep using EthicApp, please read and accept it.',
        firstSignInIntro: 'An administrator created your account. Before you sign in for the first time, please read and accept the Privacy Policy of this installation.',
        requiredIntro: 'Before you continue, please read and accept the Privacy Policy of this installation.',
        checkbox: 'I have read and accept the Privacy Policy.'
      },
      'sign-up-notice': {
        name: 'Sign-up notice',
        updatedTitle: 'We have updated the sign-up notice',
        updatedIntro: 'To keep using EthicApp, please read and accept it.',
        firstSignInIntro: 'An administrator created your account. Before you sign in for the first time, please read and accept the sign-up notice of this installation.',
        requiredIntro: 'Before you continue, please read and accept the sign-up notice of this installation.',
        checkbox: 'I have read and accept the sign-up notice.'
      }
    },
    pageTitle: 'Accept the texts',
    firstSignInTitle: 'Before you start',
    requiredTitle: 'Before you continue',
    previousVersion: 'You accepted version {{version}} on {{date}}.',
    previousBundled: 'You accepted the text included with EthicApp on {{date}}.',
    versionLine: 'Version {{version}} · published on {{date}}',
    bundledLine: 'Text included with EthicApp',
    openSeparately: 'Open in a separate page',
    changeReason: 'What changed:',
    step: 'Text {{current}} of {{total}}',
    accept: 'Accept and continue',
    accepting: 'Saving...',
    decline: 'I do not accept: sign out',
    declineHelp: 'If you do not accept, you cannot use the application.',
    contact: 'For questions, or to close your account, write to {{contact}}.',
    loading: 'Loading the text...',
    loadError: 'We could not load the text you need to accept. Try again.',
    retry: 'Try again',
    acceptError: 'We could not save your acceptance. Try again.',
    textChanged: 'The text changed while you were reading it. Read the current version and accept it.',
    expired: 'Your sign-in expired. Sign in again.',
    backToLogin: 'Back to sign in'
  },
  cookieNotice: {
    title: 'Cookie and session information',
    closeLabel: 'Close notice',
    acceptLabel: 'Understood',
    linksPrefix: 'You can review',
    privacyPolicy: 'the privacy policy',
    linksConnector: 'and',
    termsOfService: 'the terms of service'
  }
};

export default enUS;
