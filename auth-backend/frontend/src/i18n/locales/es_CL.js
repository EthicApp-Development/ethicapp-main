const esCL = {
  passwordField: {
    defaultLabel: 'Contraseña',
    visibility: {
      show: 'Ver',
      hide: 'Ocultar'
    }
  },
  login: {
    title: 'Iniciar sesión',
    subtitle: 'Accede con tus credenciales',
    noAccount: '¿No tienes cuenta?',
    createAccount: 'Crear cuenta',
    emailLabel: 'Correo electrónico',
    passwordLabel: 'Contraseña',
    forgotPassword: '¿Has olvidado tu contraseña?',
    submit: 'Entrar',
    submitting: 'Accediendo...',
    checkingSession: 'Verificando tu sesión...',
    continuePolicyPrefix: 'Al continuar, aceptas nuestra',
    privacyPolicy: 'Política de Privacidad',
    termsOfUse: 'Términos de Uso',
    continuePolicyConnector: 'y',
    continuePolicySuffix: '.',
    errors: {
      emailRequired: 'El correo electrónico es obligatorio.',
      passwordRequired: 'La contraseña es obligatoria.',
      genericLoginError: 'No se ha podido iniciar sesión. Verifica tus credenciales.'
    },
    notices: {
      accountConfirmed: 'Tu cuenta fue confirmada. Ya puedes iniciar sesión.',
      confirmationInvalid: 'El enlace de confirmación es inválido o expiró. Usa recuperación de contraseña para solicitar uno nuevo.',
      confirmationError: 'No fue posible confirmar tu cuenta. Usa recuperación de contraseña para solicitar un nuevo enlace.',
      passwordChanged: 'Tu contraseña fue actualizada correctamente. Debes volver a iniciar sesión.',
      textsDeclined: 'Cerraste la sesión sin aceptar. No podrás entrar a EthicApp hasta que aceptes.',
      textsDeclinedContact: 'Para consultas o para cerrar tu cuenta, escribe a {{contact}}.'
    }
  },
  register: {
    pageTitle: 'Crear cuenta',
    pageSubtitle: 'Completa tus datos para registrarte',
    fields: {
      firstname: 'Nombre',
      lastname: 'Apellido',
      email: 'Correo electrónico',
      gender: 'Género',
      password: 'Contraseña',
      passwordConfirmation: 'Confirmar contraseña'
    },
    placeholders: {
      gender: 'Selecciona una opción'
    },
    genderOptions: {
      female: 'Femenino',
      male: 'Masculino',
      other: 'Otro'
    },
    emailHelpText: 'Revisa que tu correo esté bien escrito: te enviaremos de inmediato un mensaje para confirmar tu cuenta.',
    passwordRules: {
      helpText: 'Mínimo {{minLength}} caracteres y al menos {{minSymbols}} símbolos.',
      minLength: 'Mínimo {{minLength}} caracteres',
      minSymbols: 'Al menos {{minSymbols}} símbolos'
    },
    submit: 'Crear cuenta',
    submitting: 'Registrando...',
    privacyAcceptancePrefix: 'He leído y acepto la',
    privacyPolicy: 'Política de Privacidad',
    privacyVersion: '(versión {{version}})',
    termsConnector: 'y los',
    termsOfUse: 'Términos de Uso',
    privacyAcceptanceSuffix: '.',
    // El aviso de registro de la instalación, o el incluido, en su recuadro
    // sobre la casilla (épica #1245).
    signUpNoticeLabel: 'Aviso de registro',
    alreadyHaveAccount: '¿Ya tienes cuenta?',
    signInLink: 'Iniciar sesión',
    sent: {
      title: 'Revisa tu correo',
      subtitle: 'Falta un paso para activar tu cuenta',
      sentTo: 'Tu cuenta está creada. Te enviamos un mensaje para confirmarla a:',
      openLink: 'Abre ese mensaje y sigue su enlace. No podrás iniciar sesión hasta confirmar tu cuenta.',
      checkSpam: 'Si no lo ves en unos minutos, revisa la carpeta de spam o de correo no deseado.',
      wrongEmailQuestion: '¿La dirección está mal escrita? Entonces el mensaje no te llegará: corrígela y crea la cuenta de nuevo.',
      correctEmail: 'Corregir mi correo',
      notArrivedPrefix: '¿Pasó un rato y no llegó?',
      requestNewLink: 'Pide un enlace nuevo',
      notArrivedSuffix: ': te enviaremos uno para elegir tu contraseña, y al usarlo tu cuenta quedará confirmada.',
      goToLogin: 'Ir a iniciar sesión'
    },
    recoverPasswordLink: 'Recuperar contraseña',
    errors: {
      firstnameRequired: 'El nombre es obligatorio.',
      lastnameRequired: 'El apellido es obligatorio.',
      emailRequired: 'El correo electrónico es obligatorio.',
      emailInvalid: 'Introduce un correo electrónico válido.',
      genderRequired: 'Debes seleccionar una opción.',
      passwordRequired: 'La contraseña es obligatoria.',
      passwordInvalid: 'La contraseña debe tener al menos {{minLength}} caracteres y {{minSymbols}} símbolos.',
      passwordConfirmationRequired: 'Debes confirmar la contraseña.',
      passwordMismatch: 'Las contraseñas no coinciden.',
      privacyAcceptanceRequired: 'Debes aceptar la Política de Privacidad y los Términos de Uso para crear una cuenta.',
      textsUnavailable: 'No se pudieron cargar los textos de privacidad. Recarga la página e inténtalo de nuevo.',
      textsChanged: 'Los textos de privacidad cambiaron mientras completabas el formulario. Revísalos y vuelve a marcar la casilla.',
      recaptchaRequired: 'Debes completar el reCAPTCHA.',
      emailAlreadyRegistered: 'Ya existe una cuenta con ese correo electrónico.',
      genericRegisterError: 'No se ha podido completar el registro. Inténtalo de nuevo.'
    }
  },
  forgotPassword: {
    pageTitle: 'Recuperar contraseña',
    pageSubtitle: 'Te ayudaremos a restablecer el acceso a tu cuenta',
    emailLabel: 'Correo electrónico',
    instructions:
      'Introduce el correo asociado a tu cuenta y te enviaremos un enlace para restablecer tu contraseña.',
    submit: 'Enviar instrucciones',
    submitting: 'Enviando...',
    backToLogin: 'Volver a iniciar sesión',
    successMessage:
      'Si existe una cuenta asociada a ese correo, recibirás instrucciones para restablecer la contraseña. Las cuentas pendientes se pueden activar desde ese enlace.',
    errors: {
      emailRequired: 'El correo electrónico es obligatorio.',
      emailInvalid: 'Introduce un correo electrónico válido.',
      recaptchaRequired: 'Debes completar el reCAPTCHA.',
      genericForgotError: 'No se ha podido procesar la solicitud. Inténtalo de nuevo.'
    }
  },
  resetPassword: {
    pageTitle: 'Nueva contraseña',
    pageSubtitle: 'Introduce tu nueva contraseña para recuperar el acceso',
    passwordLabel: 'Nueva contraseña',
    passwordConfirmationLabel: 'Confirmar nueva contraseña',
    submit: 'Actualizar contraseña',
    submitting: 'Actualizando...',
    backToLogin: 'Volver a iniciar sesión',
    successMessage: 'La contraseña se actualizó correctamente. Si tu cuenta estaba pendiente de confirmación, ya quedó activa. Serás redirigido para iniciar sesión.',
    passwordRules: {
      helpText: 'Mínimo {{minLength}} caracteres y al menos {{minSymbols}} símbolos.',
      minLength: 'Mínimo {{minLength}} caracteres',
      minSymbols: 'Al menos {{minSymbols}} símbolos'
    },
    errors: {
      invalidToken: 'El enlace de recuperación no es válido.',
      passwordRequired: 'La nueva contraseña es obligatoria.',
      passwordInvalid: 'La contraseña debe tener al menos {{minLength}} caracteres y {{minSymbols}} símbolos.',
      passwordConfirmationRequired: 'Debes confirmar la contraseña.',
      passwordMismatch: 'Las contraseñas no coinciden.',
      genericResetError: 'No se ha podido restablecer la contraseña. Solicita un nuevo enlace.'
    }
  },
  notFound: {
    code: '404',
    title: 'Página no encontrada',
    message: 'La página solicitada no existe o fue movida.',
    backToLogin: 'Volver a iniciar sesión'
  },
  legal: {
    back: 'Volver',
    // The date an installation published its own version of the text.
    publishedAt: 'Última actualización: {{date}}',
    linkOpensInNewTab: 'se abre en una pestaña nueva',
    fallbacks: {
      institutionName: 'la institución operadora de esta instalación de EthicApp',
      privacyContact: 'el contacto institucional de protección de datos'
    },
    privacy: {
      title: 'Política de Privacidad',
      updatedAt: 'Última actualización: 5 de diciembre de 2026'
    },
    terms: {
      title: 'Términos de Uso',
      updatedAt: 'Última actualización: 29 de octubre de 2026'
    }
  },
  // Lo que un inicio de sesión pide aceptar antes de entrar (#1250).
  acceptTexts: {
    documents: {
      privacy: {
        name: 'Política de privacidad',
        updatedTitle: 'Hemos actualizado la Política de privacidad',
        updatedIntro: 'Para seguir usando EthicApp necesitamos que la leas y la aceptes.',
        firstSignInIntro: 'Un administrador creó tu cuenta. Antes de entrar por primera vez necesitamos que leas y aceptes la Política de privacidad de esta instalación.',
        requiredIntro: 'Antes de continuar necesitamos que leas y aceptes la Política de privacidad de esta instalación.',
        checkbox: 'He leído y acepto la Política de privacidad.'
      },
      'sign-up-notice': {
        name: 'Aviso de registro',
        updatedTitle: 'Hemos actualizado el Aviso de registro',
        updatedIntro: 'Para seguir usando EthicApp necesitamos que lo leas y lo aceptes.',
        firstSignInIntro: 'Un administrador creó tu cuenta. Antes de entrar por primera vez necesitamos que leas y aceptes el Aviso de registro de esta instalación.',
        requiredIntro: 'Antes de continuar necesitamos que leas y aceptes el Aviso de registro de esta instalación.',
        checkbox: 'He leído y acepto el Aviso de registro.'
      }
    },
    pageTitle: 'Aceptar los textos',
    firstSignInTitle: 'Antes de empezar',
    requiredTitle: 'Antes de continuar',
    previousVersion: 'Aceptaste la versión {{version}} el {{date}}.',
    previousBundled: 'Aceptaste el texto incluido con EthicApp el {{date}}.',
    versionLine: 'Versión {{version}} · publicada el {{date}}',
    bundledLine: 'Texto incluido con EthicApp',
    openSeparately: 'Abrir en una página aparte',
    changeReason: 'Qué cambió:',
    step: 'Texto {{current}} de {{total}}',
    accept: 'Aceptar y continuar',
    accepting: 'Guardando...',
    decline: 'No acepto: cerrar sesión',
    declineHelp: 'Si no aceptas, no podrás entrar a la aplicación.',
    contact: 'Para consultas o para cerrar tu cuenta, escribe a {{contact}}.',
    loading: 'Cargando el texto...',
    loadError: 'No pudimos cargar el texto que debes aceptar. Vuelve a intentarlo.',
    retry: 'Reintentar',
    acceptError: 'No pudimos guardar tu aceptación. Vuelve a intentarlo.',
    textChanged: 'El texto cambió mientras lo leías. Lee la versión vigente y acéptala.',
    expired: 'Tu inicio de sesión expiró. Vuelve a iniciar sesión.',
    backToLogin: 'Volver a iniciar sesión'
  },
  cookieNotice: {
    title: 'Información sobre cookies y sesión',
    closeLabel: 'Cerrar aviso',
    acceptLabel: 'Entendido',
    linksPrefix: 'Puedes consultar',
    privacyPolicy: 'la política de privacidad',
    linksConnector: 'y',
    termsOfService: 'los términos del servicio'
  }
};

export default esCL;
