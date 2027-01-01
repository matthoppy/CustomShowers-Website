import { Link } from "react-router-dom";
import LegalModal from "./LegalModal";
import TermsSections from "./TermsSections";
import { TERMS_TEXT, TERMS_UPDATED } from "@/data/termsOfSale";

const PRIVACY_TEXT = `PRIVACY POLICY
Custom Showers — Last updated: 1st March 2026

1. Who We Are
Custom Showers ("we", "us", "our") supplies bespoke shower enclosures and related glass products across the United Kingdom.
We are committed to protecting your personal data and complying with the UK General Data Protection Regulation (UK GDPR) and the Data Protection Act 2018.

2. What Information We Collect
We may collect the following personal data:
- Name
- Email address
- Phone number
- Billing address
- Project details, measurements, and specifications
- Payment and invoicing information
- Website usage data (cookies and analytics where applicable)

3. How We Collect Information
We collect information when you:
- Submit an enquiry via our website
- Request a quote
- Place an order
- Arrange delivery
- Contact us by email

4. How We Use Your Information
We use personal data to:
- Provide quotes and estimates
- Manufacture, supply, and deliver products
- Arrange delivery
- Issue invoices and process payments
- Communicate about your project
- Comply with legal and accounting obligations

We do not sell or rent your personal data.

5. Lawful Basis for Processing
We process personal data under one or more of the following lawful bases:
- Performance of a contract
- Legitimate business interests
- Legal obligations
- Consent (where required)

6. Sharing Information
We may share personal data with:
- Suppliers and manufacturers
- Payment processors
- Professional advisers

Only information necessary to perform our services is shared.

7. Data Security & Retention
We take reasonable steps to protect your data from unauthorised access or loss. Data is retained only as long as necessary for business and legal purposes.

8. Your Rights
You have the right to:
- Access your personal data
- Request correction of inaccurate data
- Request deletion (where applicable)
- Object to certain processing

You may also lodge a complaint with the Information Commissioner's Office (ICO): https://ico.org.uk

9. Contact
Custom Showers
Email: matt@customshowers.uk`;

const PrivacyContent = () => (
  <>
    <section>
      <h2 className="text-base font-semibold mb-1">1. Who We Are</h2>
      <p>Custom Showers (&ldquo;we&rdquo;, &ldquo;us&rdquo;, &ldquo;our&rdquo;) supplies bespoke shower enclosures and related glass products across the United Kingdom.</p>
      <p className="mt-2">We are committed to protecting your personal data and complying with the UK General Data Protection Regulation (UK GDPR) and the Data Protection Act 2018.</p>
    </section>
    <section>
      <h2 className="text-base font-semibold mb-1">2. What Information We Collect</h2>
      <p>We may collect the following personal data:</p>
      <ul className="list-disc pl-5 space-y-0.5 mt-1">
        <li>Name</li>
        <li>Email address</li>
        <li>Phone number</li>
        <li>Billing address</li>
        <li>Project details, measurements, and specifications</li>
        <li>Payment and invoicing information</li>
        <li>Website usage data (cookies and analytics where applicable)</li>
      </ul>
    </section>
    <section>
      <h2 className="text-base font-semibold mb-1">3. How We Collect Information</h2>
      <p>We collect information when you:</p>
      <ul className="list-disc pl-5 space-y-0.5 mt-1">
        <li>Submit an enquiry via our website</li>
        <li>Request a quote</li>
        <li>Place an order</li>
        <li>Arrange delivery</li>
        <li>Contact us by email</li>
      </ul>
    </section>
    <section>
      <h2 className="text-base font-semibold mb-1">4. How We Use Your Information</h2>
      <p>We use personal data to:</p>
      <ul className="list-disc pl-5 space-y-0.5 mt-1">
        <li>Provide quotes and estimates</li>
        <li>Manufacture, supply, and deliver products</li>
        <li>Arrange delivery</li>
        <li>Issue invoices and process payments</li>
        <li>Communicate about your project</li>
        <li>Comply with legal and accounting obligations</li>
      </ul>
      <p className="mt-2">We do not sell or rent your personal data.</p>
    </section>
    <section>
      <h2 className="text-base font-semibold mb-1">5. Lawful Basis for Processing</h2>
      <p>We process personal data under one or more of the following lawful bases:</p>
      <ul className="list-disc pl-5 space-y-0.5 mt-1">
        <li>Performance of a contract</li>
        <li>Legitimate business interests</li>
        <li>Legal obligations</li>
        <li>Consent (where required)</li>
      </ul>
    </section>
    <section>
      <h2 className="text-base font-semibold mb-1">6. Sharing Information</h2>
      <p>We may share personal data with suppliers and manufacturers, payment processors, and professional advisers. Only information necessary to perform our services is shared.</p>
    </section>
    <section>
      <h2 className="text-base font-semibold mb-1">7. Data Security &amp; Retention</h2>
      <p>We take reasonable steps to protect your data from unauthorised access or loss. Data is retained only as long as necessary for business and legal purposes.</p>
    </section>
    <section>
      <h2 className="text-base font-semibold mb-1">8. Your Rights</h2>
      <p>You have the right to access your personal data, request correction of inaccurate data, request deletion (where applicable), and object to certain processing.</p>
      <p className="mt-2">You may also lodge a complaint with the <a href="https://ico.org.uk" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Information Commissioner&apos;s Office (ICO)</a>.</p>
    </section>
    <section>
      <h2 className="text-base font-semibold mb-1">9. Contact</h2>
      <p>If you have any questions about this Privacy Policy or how we handle your data, please contact us:</p>
      <ul className="list-none pl-0 space-y-1 mt-2">
        <li><strong>Custom Showers</strong></li>
        <li>Email: <a href="mailto:matt@customshowers.uk" className="text-primary hover:underline">matt@customshowers.uk</a></li>
      </ul>
    </section>
  </>
);

const Footer = () => {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="bg-footer-bg text-footer-text">
      {/* Bottom Bar */}
      <div className="border-t border-footer-text/20">
        <div className="container mx-auto px-6 py-6">
          <div className="flex flex-col md:flex-row justify-between items-center gap-4 text-sm text-footer-text/60">
            <p>&copy; {currentYear} Custom Showers. All rights reserved.</p>
            <div className="flex flex-wrap justify-center gap-6">
              <Link to="/supply-only" className="hover:text-primary transition-colors duration-300">
                Supply Only
              </Link>
              <Link to="/blog" className="hover:text-primary transition-colors duration-300">
                Blog
              </Link>
              <LegalModal
                trigger={
                  <button className="hover:text-primary transition-colors duration-300">
                    Privacy Policy
                  </button>
                }
                title="Privacy Policy"
                lastUpdated="1st March 2026"
                downloadFilename="CustomShowers-PrivacyPolicy.txt"
                downloadContent={PRIVACY_TEXT}
              >
                <PrivacyContent />
              </LegalModal>
              <LegalModal
                trigger={
                  <button className="hover:text-primary transition-colors duration-300">
                    Terms of Sale
                  </button>
                }
                title="Terms of Sale"
                lastUpdated={TERMS_UPDATED}
                downloadFilename="CustomShowers-TermsOfSale.txt"
                downloadContent={TERMS_TEXT}
              >
                <TermsSections compact />
              </LegalModal>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
