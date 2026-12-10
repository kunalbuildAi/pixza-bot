export type ChannelInboundMessage = {
  channel: string;
  senderId: string;
  senderName?: string;
  text: string;
  fromMe?: boolean;
  groupId?: string | null;
  receivedAt: string;
};

export interface ChannelAdapter {
  readonly id: string;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(recipientId: string, text: string): Promise<void>;
  onMessage(handler: (msg: ChannelInboundMessage) => void | Promise<void>): () => void;
}
