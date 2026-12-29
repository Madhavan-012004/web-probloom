import React from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { LayoutGrid, Building2, KeyRound, Wallet, UsersRound, ScrollText, Megaphone, LogOut } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'
import '../pages/MasterBackoffice.css'
import './console.css'

const PAGES = {
    hq: [
        ['Overview', [['', 'Dashboard', 'Accounts, validity, money and sales at a glance', LayoutGrid]]],
        ['Tenants', [
            ['accounts', 'Accounts', 'Provision, renew, suspend and manage every tenant', Building2],
            ['licences', 'Licences', 'Validity, staff and device usage, offline licenses', KeyRound],
        ]],
        ['Business', [
            ['sales', 'Sales Team', 'Sales logins, their limits and what they created', UsersRound],
            ['finance', 'Finance', 'Closing amounts, collections and balance due', Wallet],
        ]],
        ['Admin', [
            ['activity', 'Activity Log', 'Everything the sales team did, newest first', ScrollText],
            ['maintenance', 'Announcements', 'Maintenance banners shown in the apps', Megaphone],
        ]],
    ],
    sales: [
        ['Overview', [['', 'Dashboard', 'Your accounts at a glance', LayoutGrid]]],
        ['Tenants', [
            ['accounts', 'Accounts', 'Create, renew and manage your accounts', Building2],
            ['licences', 'Licences', 'Validity and usage for your accounts', KeyRound],
        ]],
        ['Business', [
            ['finance', 'Finance', 'Closing amounts, collections and balance due', Wallet],
            ['activity', 'Activity Log', 'Everything you did, newest first', ScrollText],
        ]],
    ],
}

export default function ConsoleLayout({ scope }) {
    const { user, logout } = useAuth()
    const { pathname } = useLocation()
    const base = scope === 'hq' ? '/probloom-hq' : '/sales-hq'
    const all = PAGES[scope].flatMap(([, items]) => items)
    const current = pathname.slice(base.length).replace(/^\//, '').split('/')[0]
    const [, title, subtitle] = all.find(([path]) => path === current) || [current, 'New account', 'Create a Cloud or Onprime account']

    return (
        <div className="console">
            <aside className="console-side">
                <div className="console-brand"><b>ProBloom</b><span>{scope === 'hq' ? 'Head Office' : 'Sales Office'}</span></div>
                <nav className="console-nav">
                    {PAGES[scope].map(([group, items]) => (
                        <div className="console-group" key={group}>
                            <p>{group}</p>
                            {items.map(([path, name, , Icon]) => (
                                <NavLink key={path} to={path ? `${base}/${path}` : base} end={!path} className={({ isActive }) => `console-link${isActive ? ' active' : ''}`}>
                                    <Icon size={16} />{name}
                                </NavLink>
                            ))}
                        </div>
                    ))}
                </nav>
                <div className="console-user">
                    <div><strong title={user?.email}>{user?.name}</strong><small>{scope === 'hq' ? 'Super Admin' : 'Sales'}</small></div>
                    <button type="button" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={16} /></button>
                </div>
            </aside>
            <main className="console-main">
                <header className="console-head">
                    <div><h1>{title}</h1><p>{subtitle}</p></div>
                </header>
                <Outlet />
            </main>
        </div>
    )
}
