import { useState } from 'react';
import { Flag } from 'lucide-react';
import { ApiError } from '@duoquest/game-schema';
import { getApi } from '@/lib/api';
import { track } from '@/lib/analytics';
import { useToast } from './Toast';
import { Button, Modal, Select, Textarea } from './ui';

export function ReportModal({ open, onClose, targetType, targetId, targetLabel }: {
  open: boolean;
  onClose: () => void;
  targetType: 'player' | 'pack' | 'room' | 'content';
  targetId: string;
  targetLabel: string;
}) {
  const { push } = useToast();
  const [reason, setReason] = useState('harassment');
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);

  const submit = async () => {
    setSending(true);
    try {
      await getApi().report(targetType, targetId, reason, details.trim() || undefined);
      track('content_reported', { target_type: targetType });
      push('Report sent. Our moderation queue will review it.', 'success');
      onClose();
      setDetails('');
    } catch (e) {
      push(e instanceof ApiError ? e.message : 'Could not send the report', 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={`Report ${targetLabel}`}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted font-semibold">
          Reports are private and go to the moderation queue. If you feel unsafe, leave the room first — your seat is preserved.
        </p>
        <Select label="Reason" name="reason" value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="harassment">Harassment or bullying</option>
          <option value="inappropriate">Inappropriate content</option>
          <option value="spam">Spam or scam</option>
          <option value="privacy">Sharing private information</option>
          <option value="other">Something else</option>
        </Select>
        <Textarea label="Details (optional)" name="details" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={1000} placeholder="What happened?" />
        <Button variant="danger" loading={sending} onClick={submit} icon={<Flag className="h-4 w-4" aria-hidden />}>
          Send report
        </Button>
      </div>
    </Modal>
  );
}
