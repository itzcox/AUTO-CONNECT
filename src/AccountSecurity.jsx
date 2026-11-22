import {useEffect, useState} from 'react';

export default function AccountSecurity({request, csrf, onLogout, onRefresh}) {
  const [status,setStatus]=useState(null),[setup,setSetup]=useState(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{request('/api/security/status').then(setStatus).catch(e=>setMessage(e.message));},[request]);
  async function act(path,body={}) {
    setBusy(true);setMessage('');
    try {
      const result=await request('/api/security/'+path,{method:'POST',csrf,body});
      if(result.signInAgain){setSetup(null);setMessage('Two-factor authentication enabled. Wait for a fresh authenticator code, then sign in again.');await onLogout();return;}
      if(result.secret){setSetup(result);setMessage('Add this secret to your authenticator app, then confirm with a six-digit code.');}
      else {setMessage(path.endsWith('/send')?'Verification email sent. Copy the code below.':'Security settings updated.');await onRefresh();setStatus(await request('/api/security/status'));}
    } catch(e){setMessage(e.message);}finally{setBusy(false);}
  }
  function submit(path) {return e=>{e.preventDefault();const values=Object.fromEntries(new FormData(e.currentTarget));act(path,values);};}
  return <main className="mx-auto min-h-screen max-w-xl px-5 py-12">
    <a href="/" className="text-sm underline">Auto Connect home</a>
    <h1 className="mt-8 text-3xl">Account security</h1>
    <p role="status" className="my-5 text-sm">{message}</p>
    {!status?<p>Loading security settings…</p>:<>
      <section className="surface my-6 grid gap-4 p-6">
        <h2 className="text-xl">Email verification</h2>
        {status.emailVerified?<p>Your email is verified.</p>:<>
          <p>Verify your email before making changes on the live marketplace.</p>
          <button className="btn-primary" disabled={busy||!status.mailConnected} onClick={()=>act('email/send')}>Send verification email</button>
          {!status.mailConnected&&<p>Email delivery is awaiting service configuration.</p>}
          <form className="grid gap-3" onSubmit={submit('email/confirm')}>
            <label>Verification code from your email<input className="field mt-2" name="code" required autoComplete="off"/></label>
            <button className="btn-secondary" disabled={busy}>Verify email</button>
          </form>
        </>}
      </section>
      <section className="surface my-6 grid gap-4 p-6">
        <h2 className="text-xl">Two-factor authentication</h2>
        {status.mfaEnabled?<p>Authenticator protection is enabled. Use a fresh code with your password when signing in.</p>:<>
          <p>{status.mfaRequired?'Administrator access requires two-factor authentication.':'Add an authenticator app to protect your account.'} Keep your authenticator backed up securely; recovery currently requires operator assistance.</p>
          {!setup?<form className="grid gap-3" onSubmit={submit('mfa/setup')}>
            <label>Current password<input className="field mt-2" name="password" type="password" required maxLength={200} autoComplete="current-password"/></label>
            <button className="btn-primary" disabled={busy}>Set up authenticator</button>
          </form>:<>
            <p>In your authenticator app, add an account manually with this secret:</p>
            <code className="break-all select-all">{setup.secret}</code>
            <p>Account type: time based. Issuer: Auto Connect.</p>
            <form className="grid gap-3" onSubmit={submit('mfa/confirm')}>
              <label>Six-digit authenticator code<input className="field mt-2" name="code" inputMode="numeric" pattern="[0-9]{6}" required autoComplete="one-time-code"/></label>
              <button className="btn-primary" disabled={busy}>Enable two-factor authentication</button>
            </form>
          </>}
        </>}
      </section>
      <div className="flex gap-5"><a className="underline" href="/account">Back to account</a><button onClick={onLogout}>Sign out</button></div>
    </>}
  </main>;
}
