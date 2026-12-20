export default {
  app: {
    title: 'Consola de Gestión',
    subtitle: 'Operaciones de usuarios para entorno single-tenant'
  },
  nav: {
    aiServices: 'Servicios de IA',
    users: 'Usuarios',
    institution: 'Institución',
    installationTexts: 'Textos legales',
    diagnostics: 'Diagnóstico',
    profile: 'Perfil',
    logout: 'Cerrar sesión',
    collapseSidebar: 'Colapsar navegación',
    expandSidebar: 'Expandir navegación'
  },
  filters: {
    keywords: 'Buscar por nombre, apellido o email',
    role: 'Filtrar por rol',
    allRoles: 'Todos los roles',
    status: 'Filtrar por estado',
    allStatuses: 'Todos los estados',
    testAccount: 'Cuentas de prueba',
    allAccounts: 'Todas las cuentas',
    testAccountOptions: {
      true: 'Solo cuentas de prueba',
      false: 'Sin cuentas de prueba'
    },
    search: 'Buscar'
  },
  roles: {
    P: 'Profesor',
    A: 'Estudiante',
    S: 'Administrador'
  },
  genders: {
    F: 'Femenino',
    M: 'Masculino',
    O: 'Otro'
  },
  sensitiveAction: {
    defaultTitle: 'Confirma esta acción',
    loading: 'Revisando cómo confirmar...',
    passwordIntro: 'Para confirmar, ingresa tu contraseña de administrador y completa el reCAPTCHA.',
    passwordHelp: 'La contraseña de la cuenta de administrador con la que iniciaste sesión.',
    passkeyIntro: 'Para confirmar, usa tu passkey de administrador.',
    passkeyHelp: 'Al confirmar, el navegador te pedirá tu passkey.',
    passkeyUnsupported: 'Este administrador tiene passkeys, así que las acciones sensibles se confirman con una, pero este navegador no soporta passkeys. Usa un navegador que las soporte.',
    fields: {
      adminPassword: 'Contraseña de administrador'
    },
    actions: {
      cancel: 'Cancelar',
      close: 'Cerrar',
      confirm: 'Confirmar',
      confirmWithPasskey: 'Confirmar con passkey'
    },
    errors: {
      invalidPassword: 'La contraseña de administrador no es correcta. No se cambió nada.',
      invalidPasskey: 'No fue posible verificar la passkey. No se cambió nada.',
      invalidRecaptcha: 'La verificación reCAPTCHA falló. Complétala de nuevo. No se cambió nada.',
      passkeyRequired: 'Este administrador tiene passkeys, así que esta acción se confirma con una passkey. No se cambió nada.',
      passkeyFailed: 'La confirmación con passkey no terminó. No se cambió nada; puedes intentarlo de nuevo.'
    }
  },
  passwordRules: {
    helpText: 'Mínimo {{minLength}} caracteres y al menos {{minSymbols}} símbolos.',
    minLength: 'Al menos {{minLength}} caracteres',
    minSymbols: 'Al menos {{minSymbols}} símbolos',
    matches: 'La confirmación coincide'
  },
  pages: {
    aiServices: {
      heading: 'Servicios de IA',
      description: 'Decide si esta instalación usa servicios de IA externos a través de AI Additions, y qué servicios están permitidos.',
      loading: 'Cargando servicios de IA...',
      loadError: 'No fue posible cargar la configuración de servicios de IA.',
      noConnection: {
        title: 'Esta instalación no usa IA externa',
        body: 'No hay una conexión con AI Additions configurada, así que EthicApp no envía nada a ningún servicio de IA. Ingresa una conexión más abajo para habilitar servicios de IA.'
      },
      connection: {
        heading: 'Conexión',
        description: 'Dónde EthicApp encuentra AI Additions. Las actividades en curso siguen esta conexión cuando cambia. Las credenciales de cliente de AI Additions siguen siendo secretos del despliegue de EthicApp.',
        lastUpdated: 'Guardada por última vez el {{date}} por {{author}}.',
        lastUpdatedNoAuthor: 'Guardada por última vez el {{date}}.',
        saveSuccess: 'Conexión guardada.',
        saveError: 'No fue posible guardar la conexión.',
        removeSuccess: 'Conexión eliminada. Esta instalación ya no usa IA externa.',
        removeError: 'No fue posible eliminar la conexión.',
        testError: 'No fue posible ejecutar la prueba de conexión.',
        fields: {
          baseUrl: 'URL de AI Additions',
          baseUrlHelp: 'Una URL http:// o https:// con un host (un nombre interno de Docker o un host externo) y una ruta opcional, por ejemplo https://ai.example.org/base. No se permiten usuario, contraseña, parámetros de consulta ni fragmento; se quita la barra final.',
          keycloakPublicUrl: 'URL pública de Keycloak (opcional)',
          keycloakPublicUrlHelp: 'Solo es necesaria cuando AI Additions publica Keycloak en otra URL. Sigue las mismas reglas que la URL de AI Additions. Por defecto es la URL de AI Additions seguida de /keycloak.'
        },
        errors: {
          INVALID_BASE_URL: 'Ingresa una URL http:// o https:// de AI Additions con un host y una ruta opcional, sin usuario, contraseña, parámetros de consulta ni fragmento.',
          INVALID_KEYCLOAK_PUBLIC_URL: 'Ingresa una URL http:// o https:// de Keycloak con un host y una ruta opcional, sin usuario, contraseña, parámetros de consulta ni fragmento, o déjala vacía.'
        },
        actions: {
          test: 'Probar conexión',
          save: 'Guardar conexión',
          remove: 'Eliminar conexión'
        },
        test: {
          token: 'Solicitud de token',
          issuer: {
            label: 'Emisor del token',
            invalidToken: 'El token no es un JWT con emisor (iss), así que no fue posible verificar su emisor.',
            mismatchExplanation: 'El emisor del token no coincide con el que EthicApp espera para estas URL. Con esta conexión, EthicApp rechazaría todas las llamadas de vuelta (callbacks) de AI Additions. El emisor esperado es la URL pública de Keycloak (o la URL de AI Additions seguida de /keycloak) más /realms/<realm>.',
            expected: 'Esperado',
            actual: 'En el token',
            suggestion: 'URL pública de Keycloak que coincide con el token:',
            realmMismatch: 'El realm del token no es el que usa EthicApp (AI_ADDITIONS_KEYCLOAK_REALM), así que ninguna URL pública de Keycloak lo resuelve; revisa el despliegue de EthicApp.'
          },
          catalog: 'Lectura del catálogo',
          success: 'La conexión funciona. AI Additions ofrece {{count}} servicios.',
          failure: 'La prueba de conexión falló. Las URL no se guardaron.',
          status: {
            ok: 'OK',
            failed: 'Falló',
            skipped: 'No se intentó'
          }
        },
        confirmSave: {
          title: '¿Guardar la conexión con AI Additions?',
          body: 'EthicApp se conectará a AI Additions en {{baseUrl}}.',
          details: 'Las actividades en curso pasan a usar la nueva conexión.'
        },
        remove: {
          title: '¿Eliminar la conexión con AI Additions?',
          body: 'Esto detiene de inmediato todas las llamadas a IA, incluso en las actividades que están en curso.',
          policyKept: 'Los servicios permitidos y su historial se conservan, y vuelven a aplicarse si más adelante se guarda una conexión.',
          confirm: 'Eliminar y detener toda la IA'
        }
      },
      services: {
        heading: 'Servicios permitidos',
        description: 'Los servicios que ofrece este despliegue de AI Additions. EthicApp solo puede usar los servicios permitidos.',
        launchNotice: 'Guardar crea una nueva versión de la política. Solo la usan las actividades lanzadas después; las actividades en curso mantienen la versión con la que se lanzaron.',
        noConnection: 'Configura una conexión para ver los servicios que ofrece AI Additions.',
        loading: 'Cargando el catálogo de AI Additions...',
        empty: 'Este despliegue de AI Additions no ofrece servicios.',
        retry: 'Reintentar',
        allowService: 'Permitir {{name}}',
        yes: 'Sí',
        no: 'No',
        available: 'Disponible',
        unavailable: 'No disponible',
        noAdapters: 'Ninguno',
        adaptersHelp: 'Desactiva un adaptador para detener ese análisis o función mientras el resto del servicio sigue funcionando.',
        adapterNeedsService: 'Permite el servicio para activar o desactivar sus adaptadores.',
        enableAdapter: 'Activar {{name}}',
        scopes: {
          case: 'Análisis de casos',
          design: 'Análisis de diseños',
          response: 'Respuestas',
          chat: 'Chat',
          other: 'Otros'
        },
        note: 'Nota (opcional)',
        notePlaceholder: '¿Por qué este cambio? Por ejemplo, el curso o estudio para el que es.',
        save: 'Guardar como nueva versión',
        saveSuccess: 'Versión {{version}} guardada.',
        saveError: 'No fue posible guardar la nueva versión.',
        staleIds: 'La versión actual permite servicios que AI Additions ya no ofrece ({{ids}}). Quedan fuera de la nueva versión.',
        disallowAll: 'No permitir ningún servicio',
        disallowAllHelp: 'No es posible leer el catálogo, así que ahora no se pueden permitir servicios. Igual puedes guardar una versión que no permita ninguno.',
        disallowAllNoConnectionHelp: 'No hay una conexión configurada, así que ahora no se pueden permitir servicios. La versión actual aún permite algunos; puedes guardar una versión que no permita ninguno.',
        confirmSave: {
          title: '¿Guardar una nueva versión de la política?',
          allowed: 'La nueva versión permite estos servicios: {{services}}.',
          none: 'La nueva versión no permite ningún servicio.',
          disabledAdapters: 'Estos adaptadores quedan desactivados: {{adapters}}.',
          confirm: 'Guardar versión'
        },
        columns: {
          allowed: 'Permitido',
          service: 'Servicio',
          usesLlm: 'Usa un LLM',
          availability: 'Disponibilidad',
          adapters: 'Adaptadores de EthicApp que habilita'
        },
        errors: {
          unknownIds: 'AI Additions no ofrece estos servicios: {{ids}}.',
          catalogUnavailable: 'No fue posible leer el catálogo para verificar los servicios seleccionados.',
          unknownAdapterIds: 'Estos adaptadores no pertenecen a los servicios permitidos, así que no se pueden desactivar: {{ids}}.'
        }
      },
      history: {
        heading: 'Historial de versiones',
        description: 'Cada política guardada, de la más reciente a la más antigua. Las versiones nunca se editan. Las sesiones cuentan solo actividades lanzadas fijadas a cada versión.',
        empty: 'Aún no hay versiones.',
        current: 'Actual',
        systemAuthor: 'Sistema',
        noServices: 'Ningún servicio',
        noDisabledAdapters: 'Ninguno',
        columns: {
          version: 'Versión',
          date: 'Fecha',
          author: 'Autor',
          allowed: 'Servicios permitidos',
          disabledAdapters: 'Adaptadores desactivados',
          note: 'Nota',
          sessions: 'Sesiones lanzadas'
        }
      },
      errors: {
        not_configured: 'No hay una conexión con AI Additions configurada.',
        credentials_missing: 'EthicApp no tiene credenciales de cliente de AI Additions, por lo que no se envió ninguna solicitud. Define AI_ADDITIONS_KEYCLOAK_CLIENT_ID y AI_ADDITIONS_KEYCLOAK_CLIENT_SECRET en la configuración de despliegue de EthicApp y vuelve a desplegarlo (ver "AI Services" en INSTALL.md).',
        unreachable: 'No fue posible contactar AI Additions.',
        unauthorized: 'AI Additions rechazó las credenciales de EthicApp.',
        invalid_response: 'AI Additions respondió de forma inesperada.',
        issuer_mismatch: 'El emisor del token no es el esperado.',
        ethicapp_error: 'EthicApp no pudo completar la solicitud. Verifica que el servicio EthicApp esté en ejecución y actualizado.',
        generic: 'La solicitud falló. Intenta de nuevo en unos segundos.'
      }
    },
    users: {
      heading: 'Gestión de usuarios',
      description: 'Esta sección centralizará los flujos de administración de usuarios.',
      columns: {
        firstname: 'Nombre',
        lastname: 'Apellido',
        email: 'Email',
        role: 'Rol',
        status: 'Estado',
        createdAt: 'Creación',
        actions: 'Acciones'
      },
      status: {
        active: 'Activa',
        inactive: 'Desactivada',
        pending: 'Pendiente de confirmación'
      },
      actions: {
        view: 'Ver detalle',
        create: 'Crear cuenta'
      },
      createdAtUnknown: 'Desconocida',
      sort: {
        newestFirst: 'Ordenar de la más reciente a la más antigua',
        oldestFirst: 'Ordenar de la más antigua a la más reciente'
      },
      empty: 'No se encontraron usuarios para los filtros aplicados.',
      pagination: 'Página {{page}} de {{totalPages}} ({{total}} usuarios)',
      accountDeleted: 'Se eliminó la cuenta. Su correo puede usarse para registrarse de nuevo.',
      testAccount: 'Cuenta de prueba'
    },
    userShow: {
      heading: 'Detalle de cuenta',
      back: 'Volver',
      roleHelp: 'Solo se permite cambiar entre estudiante y profesor.',
      saveSuccess: 'Usuario actualizado correctamente.',
      saveError: 'No fue posible actualizar el usuario.',
      passwordResetSuccess: 'Se envió el correo de recuperación de contraseña.',
      passwordResetError: 'No fue posible gatillar la recuperación de contraseña.',
      impersonationError: 'No fue posible iniciar impersonación del profesor.',
      confirmAccountSuccess: 'Cuenta confirmada. {{name}} ya puede ingresar con la contraseña que eligió al registrarse.',
      confirmAccountError: 'No fue posible confirmar la cuenta.',
      unsavedChangesHint: {
        template: 'Guarda o descarta tus cambios antes de {{actions}} esta cuenta.',
        confirm: 'confirmar',
        delete: 'eliminar',
        forget: 'olvidar',
        setPassword: 'establecer la contraseña de',
        or: 'o',
        orBeforeO: 'u'
      },
      errors: {
        accountNotPending: 'Esta cuenta ya no está pendiente de confirmación, así que no se modificó. Abajo se muestra su estado actual.',
        accountChanged: 'El correo de esta cuenta cambió desde que se cargó la página, así que no se confirmó. Revisa el correo que se muestra abajo e inténtalo de nuevo.',
        userNotFound: 'Esta cuenta ya no existe.',
        invalidUserId: 'El identificador de la cuenta no es válido.'
      },
      accountStatus: {
        active: {
          label: 'Activa',
          description: 'El correo está confirmado y la persona puede ingresar.'
        },
        pending: {
          label: 'Pendiente de confirmación',
          description: 'La persona se registró, pero nunca confirmó su correo, así que todavía no puede ingresar.'
        },
        inactive: {
          label: 'Desactivada por un administrador',
          description: 'El correo fue confirmado, pero un administrador desactivó la cuenta, así que la persona no puede ingresar.'
        },
        anonymized: {
          label: 'Anonimizada',
          description: 'Esta cuenta fue anonimizada y ya no identifica a nadie.'
        }
      },
      fields: {
        firstname: 'Nombre',
        lastname: 'Apellido',
        gender: 'Género',
        role: 'Rol',
        status: 'Estado de cuenta',
        createdAt: 'Fecha de creación',
        lastLogin: 'Último login',
        email: 'Email',
        emailConfirmation: 'Confirmar email'
      },
      confirm: {
        save: {
          title: '¿Guardar los cambios de esta cuenta?',
          body: 'Se actualizará la cuenta de {{name}}.',
          confirm: 'Guardar cambios'
        },
        passwordReset: {
          title: '¿Enviar un correo de recuperación de contraseña?',
          body: 'Se enviará un correo de recuperación de contraseña a {{email}}.',
          confirm: 'Enviar correo'
        },
        confirmAccount: {
          title: '¿Confirmar esta cuenta?',
          body: 'El correo {{email}} quedará confirmado y la cuenta, activada. {{name}} podrá ingresar con la contraseña que eligió al registrarse. No se envía ningún correo.',
          confirm: 'Confirmar cuenta'
        },
        impersonation: {
          title: '¿Ingresar como este profesor?',
          body: 'Usarás EthicApp como {{name}} hasta que vuelvas a la consola de gestión.',
          confirm: 'Ingresar como profesor'
        }
      },
      status: {
        active: 'Cuenta activa',
        inactive: 'Cuenta inactiva',
        pendingActivationHelp: 'Para activar una cuenta pendiente, usa “Confirmar cuenta”.',
        createdAtUnknown: 'Desconocida (no registrada)',
        neverLoggedIn: 'Nunca'
      },
      actions: {
        save: 'Guardar cambios',
        cancel: 'Cancelar',
        triggerPasswordReset: 'Gatillar recuperación de contraseña',
        confirmAccount: 'Confirmar cuenta',
        discardChanges: 'Descartar cambios',
        impersonateProfessor: 'Ingresar como profesor'
      },
      deleteAccount: {
        action: 'Eliminar cuenta',
        title: '¿Eliminar esta cuenta?',
        body: 'La cuenta de {{name}} ({{email}}) se eliminará de forma permanente. Esta acción no se puede deshacer. Después, el correo podrá usarse para registrarse de nuevo.',
        createdAgo: 'La cuenta se creó {{age}} ({{date}}) y nunca se activó.',
        createdUnknown: 'No se sabe cuánto tiempo lleva pendiente la cuenta: se creó antes de que se registraran las fechas de creación.',
        confirm: 'Eliminar cuenta',
        error: 'No fue posible eliminar la cuenta.',
        errors: {
          accountNotDeletable: 'Solo se pueden eliminar cuentas que nunca se activaron, y esta se activó o se usó. No se eliminó; abajo se muestra su estado actual.',
          accountChanged: 'El correo de esta cuenta cambió desde que se cargó la página, así que no se eliminó. Revisa el correo que se muestra abajo e inténtalo de nuevo.',
          accountReferenced: 'Esta cuenta tiene {{data}} (tabla {{table}}), así que no se eliminó.'
        },
        referenceCategories: {
          activities: 'participaciones en actividades',
          teams: 'membresías en equipos',
          responses: 'respuestas o mensajes de chat en actividades',
          authoredContent: 'casos o diseños creados por ella',
          administration: 'registros administrativos',
          aiServices: 'trabajos o resultados de servicios de IA',
          accountData: 'datos de la cuenta'
        }
      },
      testAccount: {
        heading: 'Cuenta de prueba',
        badge: 'Cuenta de prueba',
        notMarked: 'Esta no es una cuenta de prueba.',
        help: 'Las cuentas de prueba se reservan para capacitaciones y pruebas: la anonimización programada de estudiantes las omite. Olvidar la cuenta desde esta página sigue funcionando.',
        actions: {
          mark: 'Marcar como cuenta de prueba',
          unmark: 'Quitar marca de cuenta de prueba'
        },
        confirm: {
          mark: {
            title: '¿Marcar esta cuenta como cuenta de prueba?',
            body: 'La anonimización programada de estudiantes omitirá la cuenta de {{name}} ({{email}}) hasta que se quite la marca.',
            confirm: 'Marcar como cuenta de prueba'
          },
          unmark: {
            title: '¿Quitar la marca de cuenta de prueba?',
            body: 'La cuenta de {{name}} ({{email}}) se tratará como cualquier otra, también en la anonimización programada de estudiantes.',
            confirm: 'Quitar marca'
          }
        },
        markSuccess: '{{name}} ahora es una cuenta de prueba.',
        unmarkSuccess: '{{name}} ya no es una cuenta de prueba.',
        error: 'No fue posible cambiar la marca de cuenta de prueba.',
        errors: {
          accountAnonymized: 'Esta cuenta fue anonimizada, así que no se modificó.',
          roleNotAllowed: 'Solo las cuentas de estudiante y profesor pueden ser cuentas de prueba, así que no se modificó.',
          userNotFound: 'Esta cuenta ya no existe.'
        }
      },
      textAcceptance: {
        heading: 'Aceptación de textos legales',
        loadError: 'No se pudo cargar qué textos aceptó esta cuenta.',
        columns: {
          document: 'Documento',
          version: 'Versión aceptada',
          date: 'Fecha',
          where: 'Dónde',
          status: 'Estado'
        },
        documents: {
          privacy: 'Política de privacidad',
          'sign-up-notice': 'Aviso de registro',
          terms: 'Términos de uso',
          'cookie-notice': 'Aviso de cookies'
        },
        locales: {
          es_CL: 'Español',
          en_US: 'Inglés'
        },
        version: 'Versión {{version}}',
        bundled: 'Texto incluido con EthicApp',
        bundledHash: 'SHA-256 del texto incluido: {{hash}}',
        notAccepted: 'Sin aceptar',
        contexts: {
          sign_up: 'Creación de cuenta',
          sign_in: 'Inicio de sesión'
        },
        status: {
          current: 'Al día',
          pendingVersion: 'Pendiente: versión {{version}}',
          pendingBundled: 'Pendiente: texto incluido',
          outdated: 'Versión anterior',
          unknown: 'Sin verificar'
        },
        footnote: 'Una aceptación pendiente se pide en el próximo inicio de sesión. Al anonimizar la cuenta, este registro se conserva sin datos personales.'
      }
    },
    userForget: {
      action: 'Olvidar a este estudiante',
      success: 'EthicApp olvidó a {{name}}. La cuenta quedó desactivada y anonimizada. Se pidió a los servicios de IA que borren sus datos en segundo plano.',
      error: 'No fue posible olvidar al estudiante.',
      confirm: {
        title: '¿Olvidar a este estudiante?',
        body: 'EthicApp olvidará a {{name}} ({{email}}). Esta acción no se puede deshacer.',
        detailAccount: 'La cuenta se desactiva de inmediato: las sesiones abiertas dejan de funcionar y las credenciales anteriores ya no permiten ingresar.',
        detailIdentity: 'El nombre, el correo y los datos de perfil se reemplazan por valores anónimos.',
        detailResponses: 'Las respuestas escritas y los mensajes de chat se reemplazan por un texto de relleno. Sus filas se conservan, para que los chats grupales sigan siendo coherentes.',
        detailAiServices: 'Se borra el texto que EthicApp guarda con el trabajo de los servicios de IA, y se pide al Tutor de Argumentación y a Polyadic Agents que borren lo que guardan del estudiante, en segundo plano.',
        confirm: 'Olvidar estudiante'
      },
      errors: {
        accountAnonymized: 'Esta cuenta ya estaba anonimizada, así que no se modificó. Abajo se muestra su estado actual.',
        notAStudent: 'Aquí solo se pueden olvidar cuentas de estudiantes, así que esta cuenta no se modificó.',
        accountChanged: 'El correo de esta cuenta cambió desde que se cargó la página, así que no se olvidó. Revisa la cuenta que se muestra abajo e inténtalo de nuevo.'
      },
      status: {
        heading: 'Borrado de datos',
        help: 'Los servicios de IA borran sus datos en segundo plano. Si un servicio no está disponible, se reintenta automáticamente, cada vez con más espera.',
        ethicapp: 'EthicApp',
        done: '{{service}} ✓',
        pending: '{{service}}: pendiente',
        retrying: '{{service}}: reintentando',
        failed: '{{service}}: falló',
        lastError: 'Último error: {{code}}',
        none: 'No hay borrados en servicios de IA registrados para esta cuenta: se anonimizó antes de que EthicApp pidiera a los servicios de IA olvidar a los estudiantes.',
        unavailable: 'El estado del borrado en los servicios de IA no está disponible ahora, porque no fue posible comunicarse con EthicApp.',
        retry: 'Reintentar el borrado',
        retryError: 'No fue posible reintentar el borrado ahora, porque no fue posible comunicarse con EthicApp.',
        files: 'Archivos',
        filesSummary: 'EthicApp borra en segundo plano los archivos de los casos eliminados y las imágenes de perfil: {{done}} de {{total}} borrados, {{skipped}} conservados porque otro caso todavía los usa.',
        services: {
          'argumentation-tutor': 'Tutor',
          'polyadic-agent': 'Polyadic'
        }
      }
    },
    userForgetTeacher: {
      action: 'Olvidar a este docente',
      success: 'EthicApp olvidó a {{name}}. La cuenta quedó desactivada y anonimizada, y sus materiales se trataron como lo describía el diálogo. Los archivos y los servicios de IA se borran en segundo plano.',
      error: 'No fue posible olvidar al docente.',
      plan: {
        title: '¿Olvidar a este docente?',
        body: 'EthicApp olvidará a {{name}} ({{email}}). Esta acción no se puede deshacer. Esto es lo que ocurrirá:',
        loading: 'Contando las actividades y los materiales del docente...',
        loadError: 'No fue posible contar las actividades y los materiales del docente. Cierra este diálogo e inténtalo de nuevo.',
        openActivities: 'Primero se finalizan las actividades abiertas, con aviso a sus estudiantes: {{count}}.',
        openActivitiesUnavailable: 'Actividades abiertas: {{count}}. No fue posible comunicarse con EthicApp para finalizarlas; mientras no se pueda, olvidar al docente se detiene antes de cambiar nada.',
        casesDeleted: 'Casos que se eliminan con sus archivos, porque son privados, nunca se usaron en una actividad y nunca se copiaron: {{count}}.',
        designsDeleted: 'Diseños que se eliminan, porque son privados, nunca se usaron en una actividad y nunca se copiaron: {{count}}.',
        keptWithRecipient: 'Lo que se conserva pasa a {{name}}: casos ({{cases}}), diseños ({{designs}}) y actividades ({{activities}}).',
        keptWithoutRecipient: 'Lo que se conserva queda en la cuenta anonimizada, donde nadie puede editarlo: casos ({{cases}}), diseños ({{designs}}) y actividades ({{activities}}).',
        copies: 'Las copias que hicieron otros docentes siguen funcionando: casos ({{cases}}) y diseños ({{designs}}).',
        attribution: 'El nombre del docente se mantiene como autor de sus casos y diseños, y su correo se borra en todas partes. Los textos y PDF de los casos no se modifican.',
        account: 'La cuenta se desactiva y pasa a llamarse «Former Teacher {{id}}», sus mensajes de chat se reemplazan por un texto de relleno y se pide a los servicios de IA que borren lo que guardan.',
        recipientHeading: 'Destinatario (opcional)',
        recipientHelp: 'Elige un docente activo que reciba los casos, diseños y actividades que se conservan.',
        recipientSearch: 'Buscar docentes por nombre o correo',
        recipientSearchButton: 'Buscar',
        recipientNoResults: 'Ningún otro docente activo coincide.',
        recipientSearchError: 'No fue posible buscar docentes.',
        recipientSelected: 'Destinatario: {{name}} ({{email}})',
        recipientChoose: 'Elegir',
        recipientRemove: 'Quitar destinatario',
        recipientWarning: '{{name}} quedará a cargo de las actividades y verá los nombres y las respuestas de sus estudiantes.',
        cancel: 'Cancelar',
        continue: 'Continuar'
      },
      confirm: {
        title: '¿Olvidar a este docente?',
        body: 'EthicApp olvidará a {{name}} ({{email}}). Esta acción no se puede deshacer.',
        detailActivities: 'Actividades abiertas que se finalizan primero: {{count}}.',
        detailDeleted: 'Se eliminan: casos ({{cases}}) y diseños ({{designs}}).',
        detailRecipient: 'Los casos, diseños y actividades que se conservan pasan a {{name}} ({{email}}).',
        detailNoRecipient: 'Los casos, diseños y actividades que se conservan quedan en la cuenta anonimizada.',
        detailAccount: 'La cuenta se desactiva y se anonimiza; el nombre del docente se mantiene solo como autor de sus materiales.',
        confirm: 'Olvidar docente'
      },
      errors: {
        accountAnonymized: 'Esta cuenta ya estaba anonimizada, así que no se modificó. Abajo se muestra su estado actual.',
        notATeacher: 'Esta cuenta ya no es de un docente, así que no se olvidó. Revisa la cuenta que se muestra abajo.',
        accountChanged: 'El correo de esta cuenta cambió desde que se cargó la página, así que no se olvidó. Revisa la cuenta que se muestra abajo e inténtalo de nuevo.',
        recipientUnavailable: 'El destinatario elegido ya no es un docente activo, así que no se cambió nada. Elige otro destinatario o ninguno.',
        recipientChanged: 'El correo del destinatario elegido cambió, así que no se cambió nada. Vuelve a elegir al destinatario.',
        openActivities: 'Se abrió una actividad del docente mientras se le olvidaba, así que no se anonimizó nada. Inténtalo de nuevo: primero se finalizará.',
        activitiesNotFinished: 'EthicApp no pudo finalizar las actividades abiertas del docente, así que no se anonimizó nada. Inténtalo más tarde.'
      }
    },
    profile: {
      heading: 'Perfil de administrador',
      loading: 'Cargando perfil...',
      loadError: 'No fue posible cargar el perfil de administrador.',
      passwordHeading: 'Cambiar contraseña',
      passwordDescription: 'Actualiza tu contraseña de administrador sin usar recuperación de contraseña.',
      passwordChangeSuccess: 'Contraseña actualizada correctamente.',
      passwordChangeError: 'No fue posible actualizar la contraseña.',
      passkeys: {
        heading: 'Passkeys',
        description: 'Registra una passkey para fortalecer la autenticación de administrador.',
        empty: 'Este administrador aún no tiene passkeys registradas.',
        unsupported: 'Este navegador no soporta passkeys.',
        defaultName: 'Passkey sin nombre',
        neverUsed: 'Nunca',
        createdAt: 'Creada: {{date}}',
        lastUsedAt: 'Último uso: {{date}}',
        registerSuccess: 'Passkey registrada correctamente.',
        registerError: 'No fue posible registrar la passkey.',
        deleteSuccess: 'Passkey eliminada correctamente.',
        deleteError: 'No fue posible eliminar la passkey.',
        fields: {
          name: 'Nombre de la passkey',
          namePlaceholder: 'Touch ID del MacBook, YubiKey, teléfono...',
          deletePassword: 'Contraseña actual para eliminar passkeys'
        },
        actions: {
          add: 'Agregar passkey',
          remove: 'Eliminar'
        }
      },
      fields: {
        name: 'Nombre',
        email: 'Email',
        role: 'Rol',
        currentPassword: 'Contraseña actual',
        newPassword: 'Nueva contraseña',
        passwordConfirmation: 'Confirmar nueva contraseña'
      },
      errors: {
        required: 'Completa todos los campos de contraseña.',
        weakPassword: 'La nueva contraseña debe tener al menos {{minLength}} caracteres y {{minSymbols}} símbolos.',
        passwordMismatch: 'La nueva contraseña y su confirmación no coinciden.'
      },
      actions: {
        changePassword: 'Cambiar contraseña'
      }
    },
    userCreate: {
      heading: 'Crear cuenta',
      description: 'Crea una cuenta de estudiante o profesor. La cuenta queda activa y con su correo confirmado, así que la persona puede ingresar de inmediato con la contraseña que definas aquí.',
      back: 'Volver a usuarios',
      choose: 'Selecciona una opción',
      fields: {
        firstname: 'Nombre',
        lastname: 'Apellido',
        email: 'Correo electrónico',
        gender: 'Género',
        role: 'Rol',
        locale: 'Idioma de la cuenta',
        password: 'Contraseña',
        passwordConfirmation: 'Confirma la contraseña'
      },
      emailHelp: 'Revísalo bien: la cuenta parte con este correo ya confirmado.',
      localeHelp: 'El idioma de EthicApp y del correo de bienvenida para esta persona.',
      locales: {
        es_CL: 'Español (Chile)',
        en_US: 'Inglés (Estados Unidos)'
      },
      generatePassword: 'Generar contraseña',
      copyPassword: 'Copiar contraseña',
      passwordCopied: 'Contraseña copiada',
      showPassword: 'Mostrar contraseñas',
      hidePassword: 'Ocultar contraseñas',
      generatedHint: 'Anota o copia esta contraseña ahora: EthicApp no la vuelve a mostrar ni la envía por correo. Puedes editarla o escribir otra.',
      confirmedNote: 'La cuenta se crea activa y con su correo confirmado.',
      welcomeEmailNote: 'La persona recibe un correo de bienvenida con el enlace de ingreso, la política de privacidad y los términos de uso. El correo no incluye la contraseña.',
      handOverNote: 'Entrega la contraseña a la persona por un canal seguro, fuera de EthicApp. Puedes cambiarla después desde el detalle de la cuenta.',
      privacyNotice: 'Informé a esta persona de la política de privacidad y los términos de uso de EthicApp, y asumo la responsabilidad de haberlo hecho.',
      submit: 'Crear cuenta',
      confirm: {
        title: '¿Crear esta cuenta?',
        body: 'Se creará una cuenta para {{name}} ({{email}}) con el rol {{role}}.',
        detailConfirmed: 'La cuenta queda activa y con su correo confirmado.',
        detailWelcomeEmail: 'La persona recibe un correo de bienvenida sin la contraseña.',
        detailHandOver: 'Entrega la contraseña por un canal seguro.',
        confirm: 'Crear cuenta'
      },
      created: 'Se creó la cuenta y se envió el correo de bienvenida. Entrega la contraseña a la persona por un canal seguro.',
      createdWelcomeEmailFailed: 'Se creó la cuenta, pero no se pudo confirmar el envío del correo de bienvenida. Entrega la contraseña por un canal seguro e indica a la persona el enlace de ingreso, la política de privacidad y los términos de uso.',
      error: 'No se pudo crear la cuenta.',
      errors: {
        emailAlreadyRegistered: 'Ya existe una cuenta con este correo. Búscala en la lista de usuarios.',
        privacyNoticeNotConfirmed: 'Confirma que informaste a la persona de la política de privacidad y los términos de uso.'
      }
    },
    userSetPassword: {
      action: 'Establecer contraseña',
      title: 'Establecer una contraseña para {{name}}',
      intro: 'Elige una contraseña temporal para {{name}} ({{email}}).',
      sessionsNote: 'Todas las sesiones abiertas de este usuario se cierran de inmediato.',
      handOverNote: 'Entrega la contraseña al usuario en persona. EthicApp no se la envía ni le pide cambiarla.',
      fields: {
        newPassword: 'Nueva contraseña',
        passwordConfirmation: 'Confirma la nueva contraseña'
      },
      show: 'Mostrar contraseñas',
      hide: 'Ocultar contraseñas',
      cancel: 'Cancelar',
      continue: 'Continuar',
      confirm: {
        title: '¿Establecer esta contraseña?',
        body: 'Se reemplazará la contraseña de {{name}} ({{email}}).',
        detailSessions: 'Todas las sesiones abiertas de este usuario se cierran de inmediato.',
        detailHandOver: 'Entrega la contraseña al usuario en persona.',
        confirm: 'Establecer contraseña'
      },
      success: 'Se estableció la contraseña de {{name}} y se cerraron sus sesiones abiertas. Entrégale la contraseña en persona.',
      error: 'No se pudo establecer la contraseña.',
      errors: {
        accountChanged: 'El correo de esta cuenta cambió desde que se cargó la página, así que no se estableció la contraseña. Revisa la cuenta que se muestra abajo e inténtalo de nuevo.',
        accountAnonymized: 'Esta cuenta fue anonimizada, así que no se estableció su contraseña.',
        roleNotAllowed: 'Aquí solo se puede establecer la contraseña de cuentas de estudiantes y profesores, así que no se estableció.',
        ownAccount: 'Cambia tu propia contraseña desde tu perfil.',
        notLocalAccount: 'Esta cuenta no inicia sesión con contraseña, así que no se estableció ninguna.',
        userNotFound: 'Esta cuenta ya no existe.'
      }
    },
    diagnostics: {
      heading: 'Diagnóstico de salud',
      description: 'Verifica si este despliegue puede resolver y alcanzar los servicios externos de los que depende.',
      vantagePoint: 'Los resultados muestran la red vista desde el contenedor de management-console. Los servicios del mismo proyecto de docker compose comparten su configuración DNS, por lo que normalmente ven lo mismo; un servicio con DNS o red propios puede diferir.',
      noTargets: 'No hay destinos de diagnóstico configurados. Define {{variable}} en el servicio management-console con los hosts a revisar.',
      requestError: 'No fue posible ejecutar la revisión. Intenta de nuevo en unos segundos.',
      running: 'Ejecutando revisión...',
      lastRun: 'Última ejecución: {{time}}',
      actions: {
        run: 'Ejecutar revisiones'
      },
      status: {
        ok: 'OK',
        failed: 'Falló',
        skipped: 'Omitido'
      },
      columns: {
        target: 'Destino'
      },
      dns: {
        heading: 'Resolución DNS',
        description: 'Resuelve cada destino con el resolver del sistema operativo que usan las aplicaciones y consultando directamente a los servidores DNS.',
        containerResolvers: 'Resolvers del contenedor',
        upstreamResolvers: 'Resolvers de origen (Docker)',
        upstreamUnknown: 'Docker no los informa',
        columns: {
          lookup: 'Resolver del sistema',
          resolve: 'Servidores DNS'
        }
      },
      connectivity: {
        heading: 'Conectividad saliente',
        description: 'Abre una conexión a cada destino e informa la primera etapa que falla: DNS, TCP o TLS.',
        deadlineExceeded: 'La revisión alcanzó su tiempo límite antes de terminar con todos los destinos.',
        failedAt: 'Falló en {{stage}}',
        notRun: 'No ejecutada',
        certificate: 'Emitido por {{issuer}}, válido hasta {{validTo}}',
        columns: {
          result: 'Resultado'
        },
        stages: {
          dns: 'DNS',
          tcp: 'TCP',
          tls: 'TLS'
        }
      },
      errorHints: {
        ENOTFOUND: 'El nombre no existe o el resolver no lo encontró.',
        ETIMEOUT: 'No hubo respuesta dentro del tiempo límite.',
        ESERVFAIL: 'El servidor DNS no pudo responder la consulta.',
        ECONNREFUSED: 'El host responde, pero nada acepta conexiones en este puerto.',
        ENETUNREACH: 'No hay ruta de red hacia esta dirección.',
        EHOSTUNREACH: 'No es posible alcanzar el host.',
        ENODATA: 'El nombre existe, pero no tiene direcciones.',
        EDEADLINE: 'Se alcanzó el tiempo límite total de la revisión.',
        CERT_HAS_EXPIRED: 'El certificado del servidor expiró.',
        ERR_TLS_CERT_ALTNAME_INVALID: 'El certificado del servidor no corresponde a este nombre de host.',
        DEPTH_ZERO_SELF_SIGNED_CERT: 'El servidor usa un certificado autofirmado.',
        SELF_SIGNED_CERT_IN_CHAIN: 'La cadena de certificados incluye un certificado autofirmado no confiable, lo que puede indicar un proxy que intercepta TLS.',
        UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'No fue posible verificar el certificado del servidor con una autoridad de confianza.'
      }
    },
    installationTexts: {
      heading: 'Textos legales',
      description: 'Textos que EthicApp muestra a los usuarios de esta instalación. Un texto propio reemplaza al incluido con EthicApp para ese documento e idioma.',
      breadcrumb: '{{document}} · {{locale}}',
      unknownPublisher: 'Cuenta n.º {{id}}',
      locales: {
        es_CL: 'Español',
        en_US: 'Inglés'
      },
      documents: {
        privacy: {
          name: 'Política de privacidad',
          where: 'Página /privacy y registro',
          previewWhere: 'la página de privacidad y el registro'
        },
        signUpNotice: {
          name: 'Aviso de registro',
          where: 'Formulario de creación de cuenta',
          previewWhere: 'el formulario de creación de cuenta'
        },
        terms: {
          name: 'Términos de uso',
          where: 'Página /terms',
          previewWhere: 'la página de términos de uso'
        },
        cookieNotice: {
          name: 'Aviso de cookies',
          where: 'Primera visita',
          previewWhere: 'el aviso de la primera visita'
        }
      },
      list: {
        loading: 'Cargando textos...',
        loadError: 'No se pudieron cargar los textos. Los usuarios siguen viendo la última versión publicada.',
        retry: 'Reintentar',
        columns: {
          document: 'Documento',
          locale: 'Idioma',
          current: 'Texto vigente',
          published: 'Publicado',
          actions: 'Acciones'
        },
        installationVersion: 'Propio · versión {{version}}',
        bundled: 'Incluido con EthicApp',
        publishedOn: '{{date}} · {{author}}',
        unchanged: 'Sin cambios',
        edit: 'Editar',
        history: 'Historial',
        acceptanceNote: 'Al publicar una versión nueva de la política de privacidad o del aviso de registro, o al volver al texto incluido, cada usuario deberá aceptarla en su próximo inicio de sesión, salvo que la marques como un cambio menor.'
      },
      preview: {
        newTabHint: 'se abre en una pestaña nueva'
      },
      editor: {
        loading: 'Cargando el texto...',
        loadError: 'No se pudo cargar este texto. Los usuarios siguen viendo la última versión publicada.',
        markdownLabel: 'Texto en Markdown',
        help: 'Admite títulos (##), listas (-), negrita, cursiva y enlaces que empiecen por https:// o mailto:. El HTML se muestra como texto.',
        count: '{{count}} / {{limit}} caracteres',
        overLimit: 'El texto supera el máximo permitido. Acórtalo para poder publicarlo.',
        sitePathLinks: 'El texto enlaza a rutas de este sitio, como /privacy. Un texto propio solo admite enlaces https:// y mailto:, así que esos enlaces se verán como texto. Reemplázalos por la dirección completa.',
        bundledNotice: {
          loaded: 'Se cargó el texto incluido con EthicApp, completado con los datos actuales de la página Institución. Una vez publicado, el texto ya no sigue los cambios de esa página.',
          valuesUnavailable: 'Se cargó el texto incluido con EthicApp, pero no se pudieron leer los datos de esta instalación: el nombre de la institución y el contacto de privacidad quedaron con la redacción genérica. Revísalos antes de publicar.'
        },
        previewLabel: 'Vista previa',
        previewHelp: 'Así lo verán los usuarios en {{where}}.',
        emptyPreview: 'Sin texto. No se puede publicar un texto vacío; para mostrar el texto incluido con EthicApp, usa "Volver al texto incluido" en el historial.',
        loadBundled: 'Cargar el texto incluido',
        discard: 'Descartar cambios',
        cancel: 'Cancelar',
        review: 'Revisar y publicar',
        unchangedHint: 'El texto es igual a la versión publicada.',
        discardConfirm: 'Tienes cambios sin publicar. ¿Salir y descartarlos?',
        publishedVersion: 'Publicada: versión {{version}}',
        unsaved: 'Cambios sin publicar'
      },
      publish: {
        title: 'Publicar la versión {{version}} · {{document}}',
        replacesVersion: 'reemplaza a la versión {{version}}, publicada el {{date}}.',
        replacesBundled: 'reemplaza al texto incluido con EthicApp.',
        consequencesTitle: 'Qué ocurre al publicar',
        consequences: {
          mustAccept: '{{count}} cuentas activas deberán aceptar la versión nueva en su próximo inicio de sesión. Hasta entonces no podrán entrar a la aplicación.',
          mustAcceptOne: '{{count}} cuenta activa deberá aceptar la versión nueva en su próximo inicio de sesión. Hasta entonces no podrá entrar a la aplicación.',
          mustAcceptNone: 'Hoy no hay cuentas activas en este idioma. Cada cuenta deberá aceptar la versión nueva en su próximo inicio de sesión.',
          mustAcceptUnknown: 'Cada cuenta activa deberá aceptar la versión nueva en su próximo inicio de sesión. Hasta entonces no podrá entrar a la aplicación.',
          noAcceptance: 'No se pedirá a los usuarios que acepten esta versión: queda como un cambio menor de la que aceptaron.',
          replacesVersion: 'La versión {{version}} deja de mostrarse y queda en el historial.',
          replacesBundled: 'El texto incluido con EthicApp deja de mostrarse. Puedes volver a él desde el historial.',
          visible: 'Los usuarios verán la versión nueva en {{where}} desde que carguen la página de nuevo.',
          audit: 'La publicación queda en el registro de auditoría con tu cuenta, sin el contenido del texto.'
        },
        changesFromVersion: 'Cambios respecto a la versión {{version}}',
        changesFromBundled: 'Cambios respecto al texto incluido',
        changes: {
          line: '{{sections}} · {{characters}} caracteres (antes {{previous}}).',
          sections: '{{count}} secciones modificadas ({{titles}})',
          oneSection: '1 sección modificada ({{titles}})',
          noSections: 'Sin cambios de contenido en las secciones',
          introduction: 'texto inicial',
          added: '{{title}} (nueva)',
          removed: '{{title}} (eliminada)',
          more: 'y {{count}} más'
        },
        backToText: 'Volver a revisar el texto',
        requiresAcceptance: 'Pedir a los usuarios que acepten esta versión',
        reasonLabel: 'Motivo del cambio (opcional, se guarda en el historial)',
        reasonCount: '{{count}} / {{limit}} caracteres',
        cancel: 'Cancelar',
        confirm: 'Publicar versión {{version}}',
        stepUpTitle: 'Publicar la versión {{version}}',
        stepUpDescription: '{{document}} · {{locale}}. Confirma que eres tú para publicar.'
      },
      history: {
        title: 'Historial de versiones',
        edit: 'Editar el texto',
        loading: 'Cargando el historial...',
        loadError: 'No se pudo cargar el historial. Los usuarios siguen viendo la última versión publicada.',
        columns: {
          version: 'Versión',
          published: 'Publicada',
          author: 'Por',
          reason: 'Motivo',
          acceptedBy: 'Aceptada por',
          actions: 'Acciones'
        },
        acceptedOf: '{{accepted}} de {{total}} cuentas',
        acceptedOfOne: '{{accepted}} de {{total}} cuenta',
        accounts: '{{count}} cuentas',
        accountsOne: '{{count}} cuenta',
        noRecord: 'Sin registro',
        minorChange: 'Cambio menor: sin nueva aceptación',
        versionLabel: 'Versión {{version}}',
        current: 'Vigente',
        returnedToBundled: 'Vuelta al texto incluido',
        view: 'Ver',
        useAsDraft: 'Usar como borrador',
        bundledLabel: 'Texto incluido',
        bundledPublished: 'Incluido con EthicApp',
        bundledReason: 'Texto por defecto',
        close: 'Cerrar',
        previewTitle: 'Versión {{version}}',
        notices: {
          published: 'Se publicó la versión {{version}}. Los usuarios la verán desde que carguen la página de nuevo.',
          reset: 'Se volvió al texto incluido con EthicApp (versión {{version}} del historial).'
        },
        empty: {
          title: 'Este documento no tiene versiones propias',
          body: 'Los usuarios ven el texto incluido con EthicApp. Edita el texto para publicar la primera versión de esta instalación.'
        }
      },
      reset: {
        title: 'Volver al texto incluido con EthicApp',
        description: 'Deja de mostrarse el texto propio. Los usuarios deberán aceptar el texto incluido en su próximo inicio de sesión. Las versiones anteriores se conservan en este historial.',
        descriptionNotAsked: 'Deja de mostrarse el texto propio. Las versiones anteriores se conservan en este historial.',
        requiresAcceptance: 'Pedir a los usuarios que acepten el texto incluido',
        action: 'Volver al texto incluido',
        stepUpTitle: 'Volver al texto incluido',
        stepUpDescription: '{{document}} · {{locale}}. Confirma que eres tú para volver al texto incluido con EthicApp.',
        consequences: {
          bundledShown: 'Deja de mostrarse el texto propio: los usuarios verán el texto incluido con EthicApp desde que carguen la página de nuevo, y cada cuenta deberá aceptarlo en su próximo inicio de sesión.',
          bundledShownNotAsked: 'Deja de mostrarse el texto propio: los usuarios verán el texto incluido con EthicApp desde que carguen la página de nuevo.',
          historyKept: 'Las versiones anteriores se conservan en el historial, y puedes usar cualquiera como borrador.',
          audit: 'El cambio queda en el registro de auditoría con tu cuenta.'
        },
        confirm: 'Volver al texto incluido'
      },
      errors: {
        versionConflict: 'Otro administrador cambió este texto mientras lo editabas, así que no se publicó nada. Tu borrador sigue aquí; revisa la versión vigente en el historial antes de publicar.',
        resetConflict: 'Otro administrador cambió este texto en el intertanto, así que no se cambió nada. El historial muestra ahora la versión vigente.',
        unchangedContent: 'El texto es igual a la versión vigente. No se publicó nada.',
        alreadyBundled: 'Este documento ya muestra el texto incluido con EthicApp. No se cambió nada.',
        emptyContent: 'No se puede publicar un texto vacío.',
        contentTooLong: 'El texto supera el máximo de 20.000 caracteres.',
        changeReasonTooLong: 'El motivo supera los 200 caracteres.',
        unknownDocument: 'Este documento no existe.',
        bundledRevisionUnavailable: 'No se pudo consultar qué texto incluido distribuye EthicApp, así que no se cambió nada. Inténtalo de nuevo en unos minutos.',
        saveFailed: 'No fue posible completar la acción. Revisa el historial antes de intentarlo de nuevo.'
      }
    },
    institution: {
      heading: 'Institución',
      description: 'Configura la identidad institucional y los contactos de soporte para esta instalación de EthicApp.',
      loading: 'Cargando institución...',
      loadError: 'No fue posible cargar la configuración institucional.',
      saveSuccess: 'Configuración institucional actualizada correctamente.',
      saveError: 'No fue posible actualizar la configuración institucional.',
      logoHelp: 'PNG o JPG, máximo 1 MB.',
      fields: {
        name: 'Nombre de la institución',
        logo: 'Logo institucional',
        firstname: 'Nombre',
        lastname: 'Apellido',
        email: 'Email',
        phoneCountryCode: 'Código de país',
        phoneNumber: 'Teléfono'
      },
      contacts: {
        technical: 'Contacto técnico',
        academic: 'Contacto académico',
        data_privacy: 'Contacto de protección de datos'
      },
      errors: {
        nameRequired: 'El nombre de la institución es obligatorio.',
        invalidLogoType: 'El logo debe ser una imagen PNG o JPG.',
        invalidLogoData: 'No fue posible procesar el archivo del logo.',
        logoTooLarge: 'El logo supera el límite de 1 MB.'
      },
      actions: {
        save: 'Guardar institución',
        removeLogo: 'Quitar logo'
      }
    }
  }
};
