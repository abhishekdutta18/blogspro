import 'dotenv/config';
async function test() {
  const vaultUrl = 'https://blogspro-pulse.abhishek-dutta1996.workers.dev';
  const vaultSecret = process.env.VAULT_MASTER_KEY;
if (!vaultSecret) throw new Error('VAULT_MASTER_KEY is not set');
  console.log('Sending request to vault...');
  const res = await fetch(`${vaultUrl}/vault`, { method: 'POST', headers: { 'X-Vault-Auth': vaultSecret } });
  const text = await res.text();
  console.log('Vault Response:', text);
}
test();
