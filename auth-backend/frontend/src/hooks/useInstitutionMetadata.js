import { useEffect, useState } from 'react';
import { fetchInstitution } from '../api/authApi';

const EMPTY_METADATA = {
  name: '',
  privacyContact: '',
  // `MM-DD` dates the installation configures for the periodic anonymization
  // of student accounts; empty when it configures none.
  anonymizationDates: [],
  // Whether the installation has an AI Additions connection.
  aiServices: false
};

export function useInstitutionMetadata() {
  const [metadata, setMetadata] = useState(EMPTY_METADATA);

  useEffect(() => {
    let isMounted = true;

    fetchInstitution()
      .then((institution) => {
        if (!isMounted) {
          return;
        }

        setMetadata({
          name: String(institution?.name || '').trim(),
          privacyContact: String(institution?.privacyContact || '').trim(),
          anonymizationDates: Array.isArray(institution?.anonymizationDates)
            ? institution.anonymizationDates
            : [],
          aiServices: institution?.aiServices === true
        });
      })
      .catch(() => {
        if (isMounted) {
          setMetadata(EMPTY_METADATA);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  return metadata;
}
