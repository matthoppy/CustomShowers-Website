import Navigation from "../components/Navigation";
import Footer from "../components/Footer";
import TermsSections from "../components/TermsSections";
import { TERMS_UPDATED } from "@/data/termsOfSale";
import { usePageMeta } from "@/seo/usePageMeta";
import { TERMS } from "@/seo/meta";

/** The terms of sale. The address stays /terms-of-trade so existing links work. */
const TermsOfTrade = () => {
  usePageMeta(TERMS);
  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />
      <main className="flex-grow container mx-auto px-6 pt-32 pb-16 max-w-4xl">
        <h1 className="text-3xl font-bold mb-2">Terms of Sale</h1>
        <p className="text-sm text-gray-500 mb-10">Custom Showers &mdash; Last updated: {TERMS_UPDATED}</p>

        <div className="prose prose-gray max-w-none space-y-8">
          <TermsSections />
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default TermsOfTrade;
