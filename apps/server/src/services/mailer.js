import { config } from '../config.js';

let transport = null;

async function getTransport() {
  if (!transport) {
    // Loaded on the first email, so other cold starts don't pay for it
    const { default: nodemailer } = await import('nodemailer');
    const { host, port, user, pass } = config.mail;
    transport = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: { user, pass },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 12000
    });
  }
  return transport;
}

export const mailer = {
  /** Whether this server can send email. Without it, sign-up needs no code and a password can't be reset. */
  enabled: () => Boolean(config.mail.user && config.mail.pass),

  /** @param {{ to: string, subject: string, text: string }} message */
  async send({ to, subject, text }) {
    const smtp = await getTransport();
    await smtp.sendMail({ from: { name: 'Budget Planner', address: config.mail.from }, to, subject, text });
  }
};
