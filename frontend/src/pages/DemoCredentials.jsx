import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { ShieldCheck, KeyRound, Copy, Check, LogIn, ArrowLeft, UserCheck } from 'lucide-react';
import { clearAuthSession, isAuthenticated, getStoredUser } from '../lib/auth';

const DEMO_ACCOUNTS = [
  {
    name: 'Raghavendra Rao',
    role: 'superadmin',
    roleLabel: 'Super Admin',
    badgeClass: 'bg-purple-100 text-purple-700 border-purple-200',
    username: 'demo_superadmin',
    password: 'Demo@1234',
    scope: 'All Campuses & Colleges',
    highlights: 'Unrestricted access to all modules, global settings, user management, and audit logs.'
  },
  {
    name: 'Srinivasulu Reddy',
    role: 'admin',
    roleLabel: 'Admin',
    badgeClass: 'bg-blue-100 text-blue-700 border-blue-200',
    username: 'demo_admin',
    password: 'Demo@1234',
    scope: 'Engineering & Degree Colleges',
    highlights: 'Full operational access across fee configuration, collections, concessions, and reports.'
  },
  {
    name: 'Padmavathi Devi',
    role: 'accountant',
    roleLabel: 'Accountant',
    badgeClass: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    username: 'demo_accountant',
    password: 'Demo@1234',
    scope: 'Engineering & Degree Colleges',
    highlights: 'Fee structures, collections, concessions, proceedings verification, reminders, and reports.'
  },
  {
    name: 'Ramesh Babu',
    role: 'cashier',
    roleLabel: 'Counter Cashier',
    badgeClass: 'bg-amber-100 text-amber-700 border-amber-200',
    username: 'demo_cashier',
    password: 'Demo@1234',
    scope: 'Pydah College of Engineering (B.Tech, MBA)',
    highlights: 'Counter fee collection (Cash & Bank enabled, Split disabled) and daily cashier reports.'
  },
  {
    name: 'Dr. K. Rama Krishna',
    role: 'concession_approver',
    roleLabel: 'Concession Approver',
    badgeClass: 'bg-rose-100 text-rose-700 border-rose-200',
    username: 'demo_approver',
    password: 'Demo@1234',
    scope: 'Engineering & Degree Colleges',
    highlights: 'Approve/reject single & overall concessions and approve RTF proceedings.'
  }
];

const DemoCredentials = () => {
  const navigate = useNavigate();
  const [copiedKey, setCopiedKey] = useState(null);
  const currentlyLoggedIn = isAuthenticated() ? getStoredUser() : null;

  const handleCopy = (text, key) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleSignIn = (account) => {
    // If another demo user is currently signed in, clear session so /login opens cleanly
    if (isAuthenticated()) {
      clearAuthSession();
    }
    navigate('/login', {
      state: {
        prefill: {
          username: account.username,
          password: account.password
        }
      }
    });
  };

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-8">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-xs font-semibold mb-3">
              <ShieldCheck className="w-3.5 h-3.5" />
              DEMO ENVIRONMENT ACCOUNTS
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
              Demo Login Credentials
            </h1>
            <p className="text-slate-500 text-sm mt-1">
              Select any role below and click <span className="font-medium text-slate-700">Sign In</span> to prefill the login form.
            </p>
          </div>

          <Link
            to="/login"
            className="inline-flex items-center gap-2 self-start px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-100 transition-colors shadow-sm"
          >
            <ArrowLeft className="w-4 h-4" />
            Go to Login
          </Link>
        </div>

        {currentlyLoggedIn && (
          <div className="mb-6 p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-800 text-sm flex items-center gap-2.5">
            <UserCheck className="w-4 h-4 flex-shrink-0" />
            <span>
              Currently signed in as <strong>{currentlyLoggedIn.username}</strong> ({currentlyLoggedIn.role}). Clicking <strong>Sign In</strong> on any card will switch to that account.
            </span>
          </div>
        )}

        {/* Credentials Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {DEMO_ACCOUNTS.map((acc) => (
            <div
              key={acc.username}
              className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900">{acc.name}</h2>
                    <p className="text-xs text-slate-500 mt-0.5">{acc.scope}</p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${acc.badgeClass}`}>
                    {acc.roleLabel}
                  </span>
                </div>

                <p className="text-sm text-slate-600 mb-4 leading-relaxed">
                  {acc.highlights}
                </p>

                {/* Username & Password Box */}
                <div className="bg-slate-50 rounded-xl border border-slate-200/80 p-3 space-y-2 mb-4">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500 font-medium">Username</span>
                    <div className="flex items-center gap-2">
                      <code className="font-mono font-semibold text-slate-800 bg-white px-2 py-0.5 rounded border border-slate-200">
                        {acc.username}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy(acc.username, `${acc.username}-user`)}
                        className="p-1 text-slate-400 hover:text-blue-600 transition-colors"
                        title="Copy username"
                      >
                        {copiedKey === `${acc.username}-user` ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500 font-medium flex items-center gap-1">
                      <KeyRound className="w-3.5 h-3.5" /> Password
                    </span>
                    <div className="flex items-center gap-2">
                      <code className="font-mono font-semibold text-slate-800 bg-white px-2 py-0.5 rounded border border-slate-200">
                        {acc.password}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy(acc.password, `${acc.username}-pass`)}
                        className="p-1 text-slate-400 hover:text-blue-600 transition-colors"
                        title="Copy password"
                      >
                        {copiedKey === `${acc.username}-pass` ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleSignIn(acc)}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer shadow-sm"
              >
                <LogIn className="w-4 h-4" />
                Sign In as {acc.roleLabel}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default DemoCredentials;
