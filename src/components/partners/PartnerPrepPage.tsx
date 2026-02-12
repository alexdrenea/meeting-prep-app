import { useEffect, useState } from 'react';
import PartnerPrep from './PartnerPrep';

export default function PartnerPrepPage() {
  const [partnerId, setPartnerId] = useState('');
  const [partnerName, setPartnerName] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setPartnerId(params.get('id') || '');
    setPartnerName(params.get('name') || 'Partner');
  }, []);

  if (!partnerId) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-500">No partner selected. <a href="/partners" className="text-blue-600 hover:underline">Search for a partner</a> first.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <a href="/partners" className="text-blue-600 hover:text-blue-700 text-sm">← Back to Partners</a>
      </div>
      <h1 className="text-2xl font-bold">Meeting Prep: {partnerName}</h1>
      <p className="text-gray-500 text-sm">OCP ID: <code className="bg-gray-100 px-1 rounded text-xs">{partnerId}</code></p>
      <PartnerPrep partnerId={partnerId} />
    </div>
  );
}
