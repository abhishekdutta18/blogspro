/**
 * subscriber-lookup.js — is an address already on the list?
 * The list endpoint is capped at 500 records, so look the address up by id first (sign-ups
 * are stored under their email), then scan the list for records stored under another id.
 */
export async function isSubscribed(data, email) {
  const exact = await data.get('subscribers', email).catch(err => {
    if (err.message === 'Not found') return null;
    throw err;
  });
  if (exact) return true;
  const listed = await data.getAll('subscribers');
  return listed.some(s => s.email?.toLowerCase() === email);
}
