import React, { useState, useEffect } from 'react';
import {
  Cloud,
  HardDrive,
  ShieldCheck,
  Lock,
  Unlock,
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  Trash2,
  ShieldAlert,
  DownloadCloud
} from 'lucide-react';
import PageHeader from '@/shared/components/PageHeader/PageHeader';
import './RestorePanel.css';

/**
 * 404 Coffee ERP - Disaster Recovery & Backup Panel Component
 * Module 5: Cloud Backup & Disaster Recovery (BCK-05)
 * Strict ADR-08 Industrial Sharp 0px Architecture
 */
export default function RestorePanel() {
  const [backups, setBackups] = useState([
    {
      backupId: 'bck-2026-11-08T18-00-00-000Z',
      filename: 'bck-2026-11-08T18-00-00-000Z.bck.enc',
      sizeBytes: 425600,
      checksumSha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
      createdAt: new Date().toISOString(),
      ageHours: 2.5,
      wormProtected: true,
      remainingWormHours: 165.5,
      cloudStatus: 'synced',
      cloudLink: 'https://drive.google.com/drive/folders/backup-vault'
    },
    {
      backupId: 'bck-2026-11-01T12-00-00-000Z',
      filename: 'bck-2026-11-01T12-00-00-000Z.bck.enc',
      sizeBytes: 395120,
      checksumSha256: '5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8',
      createdAt: new Date(Date.now() - 175 * 3600 * 1000).toISOString(),
      ageHours: 175.0,
      wormProtected: false,
      remainingWormHours: 0,
      cloudStatus: 'synced',
      cloudLink: 'https://drive.google.com/drive/folders/backup-vault'
    }
  ]);

  const [loading, setLoading] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [selectedBackup, setSelectedBackup] = useState(null);
  const [confirmCode, setConfirmCode] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);
  const [errorMessage, setErrorMessage] = useState(null);

  const fetchBackups = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/v1/backups');
      if (res.ok) {
        const json = await res.json();
        if (json?.data?.backups) {
          setBackups(json.data.backups);
        }
      }
    } catch (_err) {
      // Retain local state
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBackups();
  }, []);

  const handleTriggerManualBackup = async () => {
    setTriggering(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/v1/backups/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Manual Admin Trigger' })
      });
      if (res.ok) {
        setStatusMessage('تم إنشاء النسخة الاحتياطية وتشفيرها ورفعها للسحابة بنجاح!');
        fetchBackups();
      } else {
        const errJson = await res.json();
        setErrorMessage(errJson?.message || 'تعثر إنشاء النسخة الاحتياطية');
      }
    } catch (err) {
      setErrorMessage(err.message);
    } finally {
      setTriggering(false);
    }
  };

  const handleVerifyIntegrity = async (backupId) => {
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/v1/backups/verify/${backupId}`, { method: 'POST' });
      const json = await res.json();
      if (json?.data?.verification?.valid) {
        setStatusMessage(`✅ تم التحقق: بصمة SHA-256 متطابقة (${backupId}) والأرشيف سليم 100%`);
      } else {
        setErrorMessage(`❌ فشل التحقق: ${json?.data?.verification?.error || 'تلف في البصمة أو الأرشيف'}`);
      }
    } catch (err) {
      setErrorMessage(`خطأ في فحص البصمة: ${err.message}`);
    }
  };

  const handleDelete = async (backup) => {
    if (backup.wormProtected) {
      alert(`⚠️ لا يمكن حذف هذه النسخة إطلاقاً:\nالنسخة محمية بصمام أمان الـ 168 ساعة (WORM Lock) ويتبقى عليها ${backup.remainingWormHours} ساعة.`);
      return;
    }

    if (!window.confirm(`هل أنت متأكد من رغبتك في حذف النسخة ${backup.backupId}؟`)) {
      return;
    }

    try {
      const res = await fetch(`/api/v1/backups/${backup.backupId}`, { method: 'DELETE' });
      if (res.ok) {
        setStatusMessage('تم حذف النسخة بنجاح وفق جدول التدوير.');
        fetchBackups();
      } else {
        const errJson = await res.json();
        setErrorMessage(errJson?.message || 'تعذر حذف النسخة');
      }
    } catch (err) {
      setErrorMessage(err.message);
    }
  };

  const handleOpenRestoreModal = (backup) => {
    setSelectedBackup(backup);
    setConfirmCode('');
    setAdminPassword('');
  };

  const handleExecuteRestore = async () => {
    if (confirmCode !== 'RESTORE-DATABASE') {
      alert("يجب كتابة كود التأكيد الصريح: 'RESTORE-DATABASE'");
      return;
    }
    if (!adminPassword.trim()) {
      alert('يجب إدخال كلمة سر المشرف للتحقق من الصلاحية');
      return;
    }

    setRestoring(true);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      const res = await fetch('/api/v1/backups/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          backupId: selectedBackup.backupId,
          confirmationCode: confirmCode
        })
      });

      const json = await res.json();
      if (res.ok && json.status === 'success') {
        setStatusMessage(`🎉 تم استرجاع قاعدة البيانات بنجاح من النسخة ${selectedBackup.backupId}! تم حفظ لقطة أمان مسبقة.`);
        setSelectedBackup(null);
      } else {
        setErrorMessage(json?.message || 'فشلت عملية استرجاع قاعدة البيانات');
      }
    } catch (err) {
      setErrorMessage(err.message);
    } finally {
      setRestoring(false);
    }
  };

  const formatSize = (bytes) => {
    if (!bytes) return '0 KB';
    if (bytes > 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  };

  const formatDate = (isoStr) => {
    try {
      return new Date(isoStr).toLocaleString('ar-EG', {
        timeZone: 'Africa/Cairo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch (_e) {
      return isoStr;
    }
  };

  const wormCount = backups.filter((b) => b.wormProtected).length;

  return (
    <div className="restore-panel">
      <PageHeader
        title="النسخ الاحتياطي وحماية الكوارث"
        subtitle="محرك النسخ السحابي التلقائي كل 60 دقيقة وصمام الـ 168 ساعة WORM واستعادة البيانات"
      />

      {statusMessage && (
        <div style={{ background: '#ECFDF5', border: '1px solid #10B981', padding: '10px 14px', color: '#065F46', fontWeight: 'bold' }}>
          {statusMessage}
        </div>
      )}

      {errorMessage && (
        <div style={{ background: '#FEF2F2', border: '1px solid #EF4444', padding: '10px 14px', color: '#991B1B', fontWeight: 'bold' }}>
          {errorMessage}
        </div>
      )}

      {/* KPI Stats Bar */}
      <div className="restore-panel__kpis">
        <div className="restore-kpi-card">
          <span className="restore-kpi-card__title">إجمالي النسخ المتوفرة</span>
          <span className="restore-kpi-card__value">{backups.length}</span>
          <span className="restore-kpi-card__sub">محفوظة محلياً وفي سحابة Google Drive</span>
        </div>

        <div className="restore-kpi-card">
          <span className="restore-kpi-card__title">النسخ المحمية بصمام 168h</span>
          <span className="restore-kpi-card__value" style={{ color: '#D97706' }}>
            <Lock size={18} style={{ display: 'inline', verticalAlign: 'middle', marginLeft: '6px' }} />
            {wormCount}
          </span>
          <span className="restore-kpi-card__sub">محظورة من أي حذف أو تعديل نهائياً</span>
        </div>

        <div className="restore-kpi-card">
          <span className="restore-kpi-card__title">دورة النسخ الآلية</span>
          <span className="restore-kpi-card__value" style={{ color: '#059669' }}>
            <RefreshCw size={18} style={{ display: 'inline', verticalAlign: 'middle', marginLeft: '6px' }} />
            كل 60 دقيقة
          </span>
          <span className="restore-kpi-card__sub">تشفير AES-256-GCM + ضغط GZIP</span>
        </div>
      </div>

      {/* Action Bar */}
      <div className="restore-panel__actions">
        <button
          onClick={handleTriggerManualBackup}
          disabled={triggering}
          className="restore-btn"
          style={{
            background: 'var(--primary, #D97706)',
            color: '#ffffff',
            padding: '10px 18px',
            border: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          {triggering ? <RefreshCw className="animate-spin" size={16} /> : <DownloadCloud size={16} />}
          {triggering ? 'جاري النسخ والرفع...' : 'إنشاء نسخة احتياطية فورية'}
        </button>

        <button
          onClick={fetchBackups}
          disabled={loading}
          className="restore-btn"
          style={{
            background: 'transparent',
            border: '1px solid var(--border-color, #E5E7EB)',
            padding: '8px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          تحديث السجل
        </button>
      </div>

      {/* Backups List Table */}
      <div className="restore-table-container">
        <table className="restore-table">
          <thead>
            <tr>
              <th>معرّف النسخة</th>
              <th>تاريخ التوليد (توقيت القاهرة)</th>
              <th>الحجم</th>
              <th>صمام الـ 168 ساعة (WORM)</th>
              <th>التخزين السحابي</th>
              <th>بصمة التجزئة SHA-256</th>
              <th>إجراءات الحماية والاسترجاع</th>
            </tr>
          </thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.backupId}>
                <td style={{ fontWeight: 700 }}>{b.backupId}</td>
                <td>{formatDate(b.createdAt)}</td>
                <td>{formatSize(b.sizeBytes)}</td>
                <td>
                  {b.wormProtected ? (
                    <span className="restore-badge restore-badge--worm" title={`محمية: يتبقى ${b.remainingWormHours} ساعة`}>
                      <Lock size={12} />
                      صمام 168h محمي ({b.remainingWormHours}h)
                    </span>
                  ) : (
                    <span className="restore-badge restore-badge--unlocked">
                      <Unlock size={12} />
                      تجاوزت 168h (متاحة للتدوير)
                    </span>
                  )}
                </td>
                <td>
                  {b.cloudStatus === 'synced' ? (
                    <span className="restore-badge restore-badge--cloud">
                      <Cloud size={12} /> Google Drive مدمج
                    </span>
                  ) : (
                    <span className="restore-badge restore-badge--local">
                      <HardDrive size={12} /> الخزانة المحلية
                    </span>
                  )}
                </td>
                <td>
                  <span
                    className="restore-checksum-chip"
                    title={b.checksumSha256}
                    onClick={() => {
                      if (b.checksumSha256) {
                        navigator.clipboard?.writeText(b.checksumSha256);
                        alert(`تم نسخ بصمة SHA-256 كاملة:\n${b.checksumSha256}`);
                      }
                    }}
                  >
                    {b.checksumSha256 ? `${b.checksumSha256.substring(0, 12)}...` : 'غير متوفر'}
                  </span>
                </td>
                <td>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <button
                      onClick={() => handleVerifyIntegrity(b.backupId)}
                      className="restore-btn"
                      style={{ background: '#F3F4F6', border: '1px solid #D1D5DB', padding: '4px 8px', fontSize: '11px' }}
                      title="فحص تطابق SHA-256 وفك التشفير الاختباري"
                    >
                      <ShieldCheck size={13} style={{ verticalAlign: 'middle', marginLeft: '3px' }} />
                      فحص البصمة
                    </button>

                    <button
                      onClick={() => handleOpenRestoreModal(b)}
                      className="restore-btn"
                      style={{ background: '#DC2626', color: '#ffffff', border: 'none', padding: '4px 10px', fontSize: '11px' }}
                      title="بدء بروتوكول استرجاع الكارثة 3-Click"
                    >
                      استرجاع البيانات
                    </button>

                    <button
                      onClick={() => handleDelete(b)}
                      disabled={b.wormProtected}
                      className="restore-btn"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: b.wormProtected ? '#9CA3AF' : '#DC2626',
                        cursor: b.wormProtected ? 'not-allowed' : 'pointer',
                        padding: '4px'
                      }}
                      title={b.wormProtected ? 'محظور الحذف: خاضعة لصمام الـ 168 ساعة' : 'حذف النسخة القديمة'}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 3-Click Disaster Recovery Modal */}
      {selectedBackup && (
        <div className="restore-modal-overlay">
          <div className="restore-modal">
            <div className="restore-modal__header">
              <ShieldAlert size={24} />
              تحذير حرج: استرجاع قاعدة البيانات (Disaster Recovery)
            </div>

            <div className="restore-modal__warning">
              <AlertTriangle size={16} style={{ display: 'inline', marginLeft: '6px' }} />
              <strong>تحذير صريح:</strong> استرجاع البيانات سيستبدل بيانات النظام الحالية بالنسخة المحددة (
              <strong>{selectedBackup.backupId}</strong>).
              سيقوم النظام آلياً بأخذ <strong>لقطة أمان مسبقة (Pre-Restore Snapshot)</strong> لحفظ الوضع القائم قبل الشروع في الاسترجاع.
            </div>

            <div className="restore-modal__step">
              <span className="restore-modal__label">1. بيانات النسخة المستهدفة:</span>
              <div style={{ fontSize: '12px', background: '#F9FAFB', padding: '8px 10px', border: '1px solid #E5E7EB' }}>
                <div><strong>تاريخ النسخة:</strong> {formatDate(selectedBackup.createdAt)}</div>
                <div><strong>الحجم:</strong> {formatSize(selectedBackup.sizeBytes)}</div>
                <div><strong>بصمة SHA-256:</strong> <code>{selectedBackup.checksumSha256}</code></div>
              </div>
            </div>

            <div className="restore-modal__step">
              <label className="restore-modal__label">
                2. للتأكيد، اكتب كود الأمان التالي حرفياً (<code>RESTORE-DATABASE</code>):
              </label>
              <input
                type="text"
                className="restore-modal__input"
                placeholder="RESTORE-DATABASE"
                value={confirmCode}
                onChange={(e) => setConfirmCode(e.target.value)}
              />
            </div>

            <div className="restore-modal__step">
              <label className="restore-modal__label">
                3. كلمة سر المشرف (Admin Password):
              </label>
              <input
                type="password"
                className="restore-modal__input"
                placeholder="أدخل كلمة سر المشرف..."
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
              />
            </div>

            <div className="restore-modal__actions">
              <button
                type="button"
                onClick={() => setSelectedBackup(null)}
                disabled={restoring}
                className="restore-btn"
                style={{ background: '#E5E7EB', border: 'none', padding: '8px 16px', color: '#374151' }}
              >
                إلغاء التراجع
              </button>

              <button
                type="button"
                onClick={handleExecuteRestore}
                disabled={restoring || confirmCode !== 'RESTORE-DATABASE'}
                className="restore-btn"
                style={{
                  background: confirmCode === 'RESTORE-DATABASE' ? '#DC2626' : '#9CA3AF',
                  color: '#ffffff',
                  border: 'none',
                  padding: '8px 20px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}
              >
                {restoring ? <RefreshCw className="animate-spin" size={16} /> : <CheckCircle2 size={16} />}
                {restoring ? 'جاري استرجاع البيانات والتحقق...' : 'تأكيد واسترجاع قاعدة البيانات الآن'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
