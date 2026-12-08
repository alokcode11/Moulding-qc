import nodemailer from 'nodemailer';

export function verificationDelivery(config) {
  const smtp = config.smtpUrl ? new URL(config.smtpUrl) : null;
  if (smtp?.protocol === 'smtp:') smtp.searchParams.set('requireTLS', 'true');
  const mailer = smtp ? nodemailer.createTransport(smtp.toString(), { from: config.mailFrom }) : null;
  return async ({ email, code, purpose = 'activate' }) => {
    const resetting = purpose === 'reset';
    const link = config.origin + '/#' + purpose + '=' + code;
    if (!mailer) {
      console.log(`[Local email for ${email}] ${resetting ? 'Password reset' : 'Activation'} link ${link}`);
      return;
    }
    await mailer.sendMail({
      to: { name: '', address: email },
      subject: resetting ? 'Reset your PG Moulding QC password' : 'Activate your PG Moulding QC account',
      text: `${resetting ? 'Open this link to reset your password:' : 'Open this link to verify your company email and set your password:'}\n${link}\n\nThe link expires in 30 minutes.`,
    });
  };
}
