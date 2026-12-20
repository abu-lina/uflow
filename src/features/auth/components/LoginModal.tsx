'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';

import { FormInput } from '@/components/ui/FormInput';
import { FormInputGroup } from '@/components/ui/FormInputGroup';
import { LinkButton } from '@/components/ui/LinkButton';
import { signInWithEmailConfirmation } from '@/lib/auth';
import { requestAuthEmail } from '@/lib/auth-email-client';
import { useLanguage } from '@/providers/LanguageProvider';
import EmailVerificationAlert from '@/components/ui/EmailVerificationAlert';
import {
  AUTH_FIELD_RING,
  AUTH_FOCUS_RING,
  AuthDialog,
} from '@/features/auth/components/AuthDialog';

interface LoginModalProps {
  onClose: () => void;
  onSwitchMode?: () => void;
}

export function LoginModal({ onClose, onSwitchMode }: LoginModalProps) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const [formData, setFormData] = useState({
    email: '',
    password: '',
  });
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isEmailConfirmationError, setIsEmailConfirmationError] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    try {
      const { data, error: signInError } = await signInWithEmailConfirmation(
        formData.email,
        formData.password,
      );

      if (signInError) {
        if (signInError.message === 'EMAIL_NOT_CONFIRMED') {
          setError(t('login.emailNotConfirmed'));
          setIsEmailConfirmationError(true);
        } else if (
          signInError.message === 'NETWORK_ERROR' ||
          ('name' in signInError && signInError.name === 'AuthRetryableFetchError')
        ) {
          setError(t('login.networkError'));
          setIsEmailConfirmationError(false);
        } else if (signInError.message === 'EMAIL_NOT_FOUND') {
          setError(t('login.emailNotFound'));
          setIsEmailConfirmationError(false);
        } else {
          setError(t('login.invalidCredentials'));
          setIsEmailConfirmationError(false);
          toast.error(t('login.loginFailedToast'), {
            description: t('login.loginFailedDescription'),
            duration: 4000,
          });
        }
        return;
      }

      if (data) {
        onClose();
      }
    } catch (error) {
      console.error('Login error:', error);
      setError(t('login.unexpectedError'));
      setIsEmailConfirmationError(false);
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendConfirmation = async () => {
    if (!formData.email) {
      setError(t('login.enterEmailFirst'));
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const sent = await requestAuthEmail(formData.email, 'signup', language);

      if (sent) {
        setError(t('login.confirmationEmailSent'));
        setIsEmailConfirmationError(false);
        toast.success(t('login.emailSentToast'), {
          description: t('login.emailSentDescription'),
          duration: 4000,
        });
      } else {
        setError(t('login.confirmationEmailFailed'));
        toast.error(t('login.emailFailedToast'), {
          description: t('login.emailFailedDescription'),
          duration: 4000,
        });
      }
    } catch (error) {
      console.error('Resend confirmation error:', error);
      setError(t('login.confirmationEmailFailed'));
      toast.error(t('login.errorOccurredToast'), {
        description: t('login.errorOccurredDescription'),
        duration: 4000,
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthDialog title={t('login.welcomeTitle')} onClose={onClose}>
      <div className="mb-8">
        <h1 className="font-inter-tight text-3xl font-semibold text-content-heading">
          {t('login.welcomeTitle')}
        </h1>
        <p className="mt-4 font-inter text-lg text-content-muted">
          {t('login.welcomeDescription')}
        </p>
      </div>
      <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
        <FormInputGroup gap="gap-3">
          <FormInput
            required
            autoComplete="email"
            containerClassName={AUTH_FIELD_RING}
            disabled={isLoading}
            label={t('login.emailLabel')}
            placeholder={t('login.emailPlaceholder')}
            type="email"
            value={formData.email}
            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
          />
          <FormInput
            required
            autoComplete="current-password"
            containerClassName={AUTH_FIELD_RING}
            disabled={isLoading}
            label={t('login.passwordLabel')}
            placeholder={t('login.passwordPlaceholder')}
            rightIcon={showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            rightIconLabel={showPassword ? t('login.hidePassword') : t('login.showPassword')}
            type={showPassword ? 'text' : 'password'}
            value={formData.password}
            variant="with-icon"
            onChange={(e) => setFormData({ ...formData, password: e.target.value })}
            onRightIconClick={() => setShowPassword(!showPassword)}
          />
        </FormInputGroup>

        {error && (
          <div className="mt-2">
            {isEmailConfirmationError ? (
              <EmailVerificationAlert message={error} onResend={handleResendConfirmation} />
            ) : (
              <div
                className="rounded-2xl border border-danger/20 bg-danger-soft p-4 shadow-sm"
                role="alert"
              >
                <div className="flex items-start">
                  <div className="flex-shrink-0">
                    <AlertCircle className="h-5 w-5 text-danger" />
                  </div>
                  <div className="ms-3 flex-1">
                    <p className="font-inter-tight text-sm leading-[19px] text-danger">{error}</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <button
          className={`mt-3 w-full rounded-2xl bg-primary py-4 text-base font-medium text-white disabled:cursor-not-allowed disabled:opacity-50 ${AUTH_FOCUS_RING}`}
          disabled={isLoading}
          type="submit"
        >
          {isLoading ? t('login.loginButtonLoading') : t('login.loginButton')}
        </button>
      </form>
      <div className="mt-8 flex w-full flex-col items-center gap-3">
        <p className="text-center text-[11px] leading-[13px] text-content-muted">
          {t('legal.privacyStatement')}
        </p>
        <LinkButton
          className={AUTH_FOCUS_RING}
          type="button"
          onClick={() => {
            onClose();
            router.push('/forgot-password');
          }}
        >
          {t('login.forgotPassword')}
        </LinkButton>
        {onSwitchMode && (
          <LinkButton className={AUTH_FOCUS_RING} type="button" onClick={onSwitchMode}>
            {t('login.noAccount')}
          </LinkButton>
        )}
      </div>
    </AuthDialog>
  );
}
